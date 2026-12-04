import {lobbyOperationId} from '../lobby-operation.js';
import {refreshMemberNames} from '../member-names.js';
import type {InteractionContext, CommandClient} from '../../command-context.js';
import {renderEmbed} from '../../shared/render-card.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {GameBoardEmbed} from './board.embed.js';
import {artwork} from './artwork.js';
import {botMove, result, landing, winningLine, type Mark} from './rules.js';
import {boardPresentation} from './board.presentation.js';
import {replayPresentation,type Replay} from '../replay.js';

type Player = {id:string; name:string};
type Session = {
  kind:'connect_four';
  id:string; community:string; channel:string; privatePost:string; publicPost:string | null;
  x:Player; o:Player | null; mode:'bot' | 'human' | null; stage:'setup' | 'lobby' | 'playing' | 'finished';
  board:Mark[]; version:number;
  last?: {id:string; source:string; actor:string; html:string};
};
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) && !/^0+$/.test(id);

export class ConnectFourGame {
  readonly id = 'connect_four';
  readonly title = 'Connect 4';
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
    const end = result(session.board);
    const label = (mark: string) => mark === 'X' ? 'Red' : 'Yellow';
    const turn = session.board.filter(c => c === 'X').length === session.board.filter(c => c === 'O').length ? 'X' : 'O';
    const name = turn === 'X' ? session.x.name : session.o?.name;
    const status = end === 'draw' ? "It's a draw." : end ? `${end === 'X' ? session.x.name : session.o?.name} wins! (${label(end)})` : `${name}'s turn (${label(turn)})`;
    const width = 7;
    const winning = winningLine(session.board);
    const players = [session.x,session.o].map((player,index) => {
      const mark = index === 0 ? 'X' : 'O';
      const playerName = player?.name ?? 'Waiting for player';
      return {id:player?.id ?? '',mark,name:playerName,initials:player ? playerName.trim().split(/\s+/).slice(0,2).map(part => [...part][0]).join('').toUpperCase() : '?',
        active:session.stage === 'playing' && mark === turn,
        note:end === mark ? 'Winner' : end === 'draw' ? 'Draw' : `${session.mode === 'bot' && mark === 'O' ? 'Bot · ' : ''}${label(mark)}`};
    });
    return renderEmbed(GameBoardEmbed,{game:session.id,version:session.version,stage:session.stage,
      replay:replay.length?`${session.id}:${session.version}`:'',presentation:replayPresentation(boardPresentation,session.version,replay),
      status,players,
      columns:Array.from({length:width},(_,column) => {
        const target = end ? null : landing(session.board,column);
        return {index:column,label:`Drop in column ${column+1}`,disabled:target === null,
          description:end ? 'Game finished.' : target === null ? 'Column full.' : `${label(turn)} chip will land in row ${Math.floor(target/width)+1}.`,
          cells:Array.from({length:6},(_,row) => {
            const index = row*width+column, mark = session.board[index];
            return {index,mark,winning:winning.includes(index),preview:index === target ? turn : '',
              label:`Row ${row+1}, column ${column+1}: ${mark ? label(mark) : 'empty'}`};
          }),
        };
      }),
    });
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
    const drop=(cell:number,mark:string)=>{
      const styles={content:'""',position:'absolute',inset:'0px','border-radius':'999px','pointer-events':'none',opacity:'0'};
      replay.push({selector:`#disc-${cell}::before`,from:{opacity:'1'},to:{opacity:'0'},delay:700,duration:100,
        styles:{...styles,'background-color':'#152538','box-shadow':'inset 0 2px 4px #00000080'}});
      replay.push({selector:`#disc-${cell}::after`,
        from:{opacity:'1',transform:[...Array(Math.floor(cell/7)+1).fill('translateY(-100%)'),`translateY(-${Math.floor(cell/7)*6}px)`].join(' ')},
        to:{opacity:'1',transform:'translateY(0px)'},
        styles:{...styles,'background-image':mark==='X'?'linear-gradient(135deg, #f7a29d 0%, #ed756f 100%)':'linear-gradient(135deg, #ffe09a 0%, #e8ba54 100%)','box-shadow':'inset 0 0 0 2px #ffffff90'}});
    };
    if (step === 'select' && !session) {
      const mode = context.options.mode;
      if (mode !== undefined && mode !== 'bot' && mode !== 'human') return;
      session = {kind:this.id,id:game,community:context.client.communityId,channel:context.channelId,privatePost:context.source.post_id,publicPost:null,
        x:await this.player(context.client,context.userId),o:null,mode:null,stage:'setup',board:Array<Mark>(42).fill(''),version:0};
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
      const turn = session.board.filter(c => c === 'X').length === session.board.filter(c => c === 'O').length ? 'X' : 'O';
      const actor = turn === 'X' ? session.x.id : session.o?.id;
      const cell = landing(session.board,context.options.column);
      if (context.userId !== actor || !Number.isInteger(cell) || Number(cell) < 0 || Number(cell) >= session.board.length || session.board[Number(cell)]) {
        await context.update(await this.render(session)); return;
      }
      session.board[Number(cell)] = turn;
      if(session.mode==='human')drop(Number(cell),turn);
      if (session.mode === 'bot' && !result(session.board)) {
        const move = botMove(session.board);
        if (move !== null) {session.board[move] = 'O';drop(move,'O');}
      }
      if (result(session.board)) session.stage = 'finished';
      session.version++;
    } else {await context.update(await this.render(session)); return;}
    await this.commit(context,session,await this.render(session,replay));
  }
}
