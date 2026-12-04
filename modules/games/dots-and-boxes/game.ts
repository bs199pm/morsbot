import {lobbyOperationId} from '../lobby-operation.js';
import {refreshMemberNames} from '../member-names.js';
import type {InteractionContext, CommandClient} from '../../command-context.js';
import {renderEmbed} from '../../shared/render-card.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {GameBoardEmbed, type BoardCell} from './board.embed.js';
import {artwork} from './artwork.js';
import {botMove, result, score, play, initialBoard, type Board} from './rules.js';
import {boardPresentation} from './board.presentation.js';
import {replayPresentation,type Replay} from '../replay.js';

type Player = {id:string; name:string};
type Session = {
  kind:'dots_and_boxes';
  id:string; community:string; channel:string; privatePost:string; publicPost:string | null;
  x:Player; o:Player | null; mode:'bot' | 'human' | null; stage:'setup' | 'lobby' | 'playing' | 'finished';
  board:Board; version:number;
  last?: {id:string; source:string; actor:string; html:string};
};
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) && !/^0+$/.test(id);

export class DotsAndBoxesGame {
  readonly id = 'dots_and_boxes';
  readonly title = 'Dots & Boxes';
  readonly artwork = artwork;
  private locks = new Map<string,Promise<void>>();
  constructor(private readonly directory: URL) {}

  private file(community: string, game: string) {
    if (!validId(community) || !validId(game)) throw new Error('Invalid game identity.');
    return new URL(`${community}/${game}.json`,this.directory);
  }

  private async player(client: CommandClient, id: string): Promise<Player> {
    let name: string;
    try {name = await client.member.getName(id);} catch {name = `Player ${id.slice(0,6)}`;}
    return {id,name:[...name].slice(0,48).join('')};
  }

  private render(session: Session,replay:Replay=[]) {
    const end = result(session.board), turn = session.board.turn;
    const initials = (name:string) => name.trim().split(/\s+/).slice(0,2).map(part => [...part][0]).join('').toUpperCase();
    const players = [session.x,session.o].map((player,index) => {
      const mark = index === 0 ? 'X' : 'O', points = score(session.board,mark);
      const name = player?.name ?? 'Waiting for player';
      return {id:player?.id ?? '',mark,name,initials:player ? initials(name) : '?',active:session.stage === 'playing' && turn === mark,
        note:`${end === mark ? 'Winner · ' : end === 'draw' ? 'Draw · ' : ''}${points} ${points === 1 ? 'box' : 'boxes'}`};
    });
    const name = turn === 'X' ? session.x.name : session.o?.name;
    const status = end === 'draw' ? "It's a draw." : end ? `${end === 'X' ? session.x.name : session.o?.name} wins!` : `${name}'s turn.`;
    const cells:BoardCell[] = Array.from({length:49},(_,key) => {
      const row = Math.floor(key/7), column = key%7;
      const base = {key,axis:'',edge:-1,owner:'',label:'',initials:'',disabled:false,nextTurn:''};
      if (row%2 === 0 && column%2 === 0) return {...base,kind:'dot'};
      if (row%2 && column%2) {
        const index = Math.floor(row/2)*3+Math.floor(column/2), owner = session.board.boxes[index];
        const player = owner === 'X' ? session.x : session.o;
        return {...base,kind:'box',owner,initials:owner && player ? initials(player.name) : '',
          label:`Box ${Math.floor(row/2)+1}, ${Math.floor(column/2)+1}: ${owner ? player?.name : 'unclaimed'}`};
      }
      const horizontal = row%2 === 0;
      const edge = horizontal ? row/2*3+Math.floor(column/2) : 12+Math.floor(row/2)*4+column/2;
      return {...base,kind:'edge',axis:horizontal ? 'h' : 'v',edge,owner:session.board.edges[edge],
        nextTurn:play(session.board,edge)?.turn ?? '',
        label:`${horizontal ? 'Horizontal' : 'Vertical'} edge, row ${Math.floor(row/2)+1}, column ${Math.floor(column/2)+1}`,
        disabled:!!end || !!session.board.edges[edge]};
    });
    return renderEmbed(GameBoardEmbed,{game:session.id,version:session.version,stage:session.stage,status,players,cells,turn,
      replay:replay.length?`${session.id}:${session.version}`:'',presentation:replayPresentation(boardPresentation,session.version,replay)});
  }
  private posted(session: Session) {
    return renderEmbed(GameBoardEmbed,{game:session.id,version:session.version,stage:'posted'});
  }

  // Persist the authoritative turn before sending its card. A retry repeats the
  // exact response; a stale click refreshes the current state without another move.
  private async commit(context: InteractionContext, session: Session, html: string) {
    session.last = {id:context.id,source:context.source.post_id,actor:context.userId,html};
    await writeJson(this.file(session.community,session.id),session);
    await context.update(html);
  }

  async interact(context: InteractionContext) {
    const game = context.options.step === 'select' ? context.id : context.options.game;
    if (!validId(game)) return;
    const key = `${context.client.communityId}:${game}`;
    const pending = (this.locks.get(key) ?? Promise.resolve()).catch(() => {}).then(() => this.handle(context,game));
    this.locks.set(key,pending);
    try {await pending;} finally {if (this.locks.get(key) === pending) this.locks.delete(key);}
  }

  private async handle(context: InteractionContext, game: string) {
    const file = this.file(context.client.communityId,game);
    let session = await readJson(file) as Session | undefined;
    if (session && (session.id !== game || session.community !== context.client.communityId || session.channel !== context.channelId || session.kind !== this.id)) return;
    if (session?.last?.id === context.id && session.last.source === context.source.post_id && session.last.actor === context.userId) {
      await context.update(session.last.html); return;
    }
    let step = context.options.step;
    const replay:Replay=[];
    const draw=(edge:number)=>replay.push({selector:`#edge-${edge}::before`,delay:100+replay.length*500,duration:500,
      from:{opacity:'0',transform:edge<12?'scaleX(0.5)':'scaleY(0.5)'},to:{opacity:'1',transform:'scale(1)'},styles:{'transform-origin':'left top'}});
    if (step === 'select' && !session) {
      const mode = context.options.mode;
      if (mode !== undefined && mode !== 'bot' && mode !== 'human') return;
      session = {kind:this.id,id:game,community:context.client.communityId,channel:context.channelId,privatePost:context.source.post_id,publicPost:null,
        x:await this.player(context.client,context.userId),o:null,mode:null,stage:'setup',board:initialBoard(),version:0};
      if (mode === undefined) {await this.commit(context,session,await this.render(session)); return;}
      step = mode;
    }
    if (!session) {
      await context.update('<div><h2>Game unavailable</h2><p>Open /games to start a new game.</p></div>'); return;
    }
    // The old private setup never starts another public lobby, even after a retry.
    if (session.publicPost && context.source.post_id === session.privatePost && context.userId === session.x.id) {
      await context.update(await this.posted(session)); return;
    }
    if (context.source.post_id !== (session.publicPost ?? session.privatePost)) return;
    if (await refreshMemberNames(context.client, [session.x, session.o])) await writeJson(file, session);
    if (context.options.step !== 'select' && context.options.version !== session.version) {await context.update(await this.render(session)); return;}

    if (session.stage === 'setup' && context.userId === session.x.id && (step === 'bot' || step === 'human')) {
      session.version++;
      if (step === 'bot') {
        session.mode = 'bot'; session.o = {id:context.client.authorId,name:'Morsbot'}; session.stage = 'playing';
      } else {
        if (!await context.client.permission.can('sendEmbed')) {
          await context.update('<div><h2>Cannot open a lobby</h2><p>I need permission to post embeds in this channel. Open /games after access is restored.</p></div>'); return;
        }
        session.mode = 'human'; session.stage = 'lobby';
        const lobby = await this.render(session);
        const receipt = await context.client.message.sendEmbed(lobby,{operationId:await lobbyOperationId(context.id)});
        session.publicPost = receipt.id;
        await this.commit(context,session,await this.posted(session)); return;
      }
    } else if (session.stage === 'lobby' && step === 'join' && context.userId !== session.x.id && context.userId !== context.client.authorId) {
      session.o = await this.player(context.client,context.userId); session.stage = 'playing'; session.version++;
    } else if (session.stage === 'playing' && step === 'move') {
      const actor = session.board.turn === 'X' ? session.x.id : session.o?.id;
      const next = context.userId === actor ? play(session.board,context.options.edge) : null;
      if (!next) {await context.update(await this.render(session)); return;}
      session.board = next;
      if(session.mode==='human')draw(Number(context.options.edge));
      // A captured box keeps the turn, so the bot may draw several edges.
      while (session.mode === 'bot' && session.board.turn === 'O' && !result(session.board)) {
        const edge = botMove(session.board);
        if (edge === null) break;
        session.board = play(session.board,edge)!;
        draw(edge);
      }
      if (result(session.board)) session.stage = 'finished';
      session.version++;
    } else {await context.update(await this.render(session)); return;}
    await this.commit(context,session,await this.render(session,replay));
  }
}
