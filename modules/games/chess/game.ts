import {lobbyOperationId} from '../lobby-operation.js';
import {refreshMemberNames} from '../member-names.js';
import {replayPresentation} from '../replay.js';
import {pieceReplay,type PieceMove} from '../strategy-replay.js';
import type {InteractionContext, CommandClient} from '../../command-context.js';
import {renderEmbed} from '../../shared/render-card.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {GameBoardEmbed} from './board.embed.js';
import {boardPresentation, symbols, type Preview} from './board.presentation.js';
import {artwork} from './artwork.js';
import {initialBoard,position,play,botMove,type Board} from './rules.js';

type Player={id:string;name:string};
type Session={kind:string;id:string;community:string;channel:string;privatePost:string;publicPost:string|null;
  x:Player;o:Player|null;mode:'bot'|'human';stage:'lobby'|'playing'|'finished';board:Board;selected:number|null;promoteTo:number|null;version:number;
  last?:{id:string;source:string;actor:string;html:string}};
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)&&!/^0+$/.test(id);
const labels:Record<string,string>={w:'White',b:'Black'};
const square=(index:number)=>'abcdefgh'[index%8]+(8-Math.floor(index/8));
const owner=(piece:string)=>!piece?'':piece===piece.toUpperCase()?'w':'b';
const names:Record<string,string>={p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king'};

export class ChessGame {
  readonly id='chess'; readonly title='Chess'; readonly artwork=artwork;
  private locks=new Map<string,Promise<void>>();
  constructor(private readonly directory:URL) {}
  private file(community:string,game:string) {
    if(!validId(community)||!validId(game)) throw new Error('Invalid game identity.');
    return new URL(`${community}/${game}.json`,this.directory);
  }
  private async player(client:CommandClient,id:string):Promise<Player> {
    let name:string;try{name=await client.member.getName(id);}catch{name=`Player ${id.slice(0,6)}`;}
    return {id,name:[...name].slice(0,48).join('')};
  }
  private render(s:Session,replay:PieceMove[]=[]) {
    const p=position(s.board),playing=s.stage==='playing';
    const moves=s.selected===null?[]:p.moves.filter(move=>move.from===s.selected);
    const targets=new Set(moves.map(move=>move.to)),sources=new Set(p.moves.map(move=>move.from));
    const previews:Preview[]=[];
    for(const move of moves) {
      if(move.promotion && s.promoteTo!==move.to || !move.promotion && s.promoteTo!==null) continue;
      const next=play(s.board,move)!; const after=position(next);
      previews.push({id:move.promotion?`promote-${move.promotion}`:`square-${move.to}`,turn:after.end?'':after.turn,
        changes:p.cells.flatMap((piece,i)=>piece===after.cells[i]?[]:[{index:i,symbol:symbols[after.cells[i]]??'',owner:owner(after.cells[i])}])});
    }
    const players=[s.x,s.o].map((player,i)=>({id:player?.id??'',name:player?.name??'Waiting for player',side:i?'b':'w',
      active:playing && p.turn===(i?'b':'w'),note:p.end===(i?'b':'w')?'Winner':p.end==='draw'?'Draw':labels[i?'b':'w']}));
    return renderEmbed(GameBoardEmbed,{game:s.id,version:s.version,stage:s.stage,players,
      promotion:s.promoteTo!==null,replay:replay.length?`${s.id}:${s.version}`:'',presentation:replayPresentation(boardPresentation(previews),s.version,pieceReplay(replay,symbols)),
      winnerId:p.end && p.end!=='draw'?(p.end==='w'?s.x.id:s.o?.id??''):'',
      hint:p.end==='draw'?'Draw':p.end?' wins!':p.hint,
      cells:p.cells.map((piece,index)=>({index,piece,symbol:symbols[piece]??'',owner:owner(piece),dark:(Math.floor(index/8)+index%8)%2===1,
        selected:s.selected===index,target:targets.has(index),disabled:!playing||s.promoteTo!==null||(!targets.has(index)&&!sources.has(index)),
        label:`${square(index)}: ${piece?labels[owner(piece)]+' '+names[piece.toLowerCase()]:'empty'}${targets.has(index)?', legal destination':''}`})),
    });
  }
  private posted(s:Session) {return renderEmbed(GameBoardEmbed,{stage:'posted'});}
  private async commit(c:InteractionContext,s:Session,html:string) {
    s.last={id:c.id,source:c.source.post_id,actor:c.userId,html};
    await writeJson(this.file(s.community,s.id),s);await c.update(html);
  }
  async interact(c:InteractionContext) {
    const game=c.options.step==='select'?c.id:c.options.game;if(!validId(game))return;
    const key=`${c.client.communityId}:${game}`;
    const task=(this.locks.get(key)??Promise.resolve()).catch(()=>{}).then(()=>this.handle(c,game));
    this.locks.set(key,task);try{await task;}finally{if(this.locks.get(key)===task)this.locks.delete(key);}
  }
  private async handle(c:InteractionContext,game:string) {
    let s=await readJson(this.file(c.client.communityId,game)) as Session|undefined;
    if(s&&(s.kind!==this.id||s.community!==c.client.communityId||s.channel!==c.channelId||s.id!==game))return;
    if(s?.last?.id===c.id&&s.last.source===c.source.post_id&&s.last.actor===c.userId){await c.update(s.last.html);return;}
    const step=c.options.step;
    const replay:PieceMove[]=[];
    if(step==='select'&&!s) {
      const mode=c.options.mode;if(mode!=='bot'&&mode!=='human')return;
      if(mode==='human'&&!await c.client.permission.can('sendEmbed')){await c.update('<div><p>I need permission to post a lobby in this channel. Open /games after access is restored.</p></div>');return;}
      s={kind:this.id,id:game,community:c.client.communityId,channel:c.channelId,privatePost:c.source.post_id,publicPost:null,
        x:await this.player(c.client,c.userId),o:mode==='bot'?{id:c.client.authorId,name:'Morsbot'}:null,mode,stage:mode==='bot'?'playing':'lobby',
        board:initialBoard(),selected:null,promoteTo:null,version:0};
      if(mode==='human') {const receipt=await c.client.message.sendEmbed(await this.render(s),{operationId:await lobbyOperationId(c.id)});s.publicPost=receipt.id;}
      await this.commit(c,s,mode==='human'?await this.posted(s):await this.render(s));return;
    }
    if(!s){await c.update('<div><p>Game unavailable. Open /games to start again.</p></div>');return;}
    if(s.publicPost&&c.source.post_id===s.privatePost&&c.userId===s.x.id){await c.update(await this.posted(s));return;}
    if(c.source.post_id!==(s.publicPost??s.privatePost))return;
    if(await refreshMemberNames(c.client,[s.x,s.o]))await writeJson(this.file(s.community,s.id),s);
    if(c.options.version!==s.version){await c.update(await this.render(s));return;}
    if(s.stage==='lobby'&&step==='join'&&c.userId!==s.x.id&&c.userId!==c.client.authorId){
      s.o=await this.player(c.client,c.userId);s.stage='playing';s.version++;
    } else if(s.stage==='playing') {
      const p=position(s.board),actor=p.turn==='w'?s.x.id:s.o?.id;
      if(c.userId!==actor){await c.update(await this.render(s));return;}
      if(step==='cancel'&&s.promoteTo!==null){s.promoteTo=null;s.version++;}
      else if(step==='move'||step==='promote') {
        const cell=c.options.cell;
        let next:Board|null=null;
        if(step==='promote'&&s.promoteTo!==null&&s.selected!==null&&typeof c.options.promotion==='string') {
          next=play(s.board,{from:s.selected,to:s.promoteTo,promotion:c.options.promotion});
        } else if(step==='move'&&s.promoteTo===null&&typeof cell==='number'&&Number.isInteger(cell)) {
          const move=p.moves.find(move=>move.from===s.selected&&move.to===cell);
          if(move?.promotion){s.promoteTo=cell;s.version++;await this.commit(c,s,await this.render(s));return;}
          if(move) next=play(s.board,move);
          else if(p.moves.some(move=>move.from===cell)) {s.selected=s.selected===cell&&p.forced===null?null:cell;s.version++;await this.commit(c,s,await this.render(s));return;}
        }
        if(!next){await c.update(await this.render(s));return;}
        if(s.mode==='human')replay.push({from:s.selected!,to:s.promoteTo??Number(cell),before:p.cells,after:position(next).cells});
        s.board=next;s.promoteTo=null;
        while(s.mode==='bot'&&position(s.board).turn==='b'&&!position(s.board).end){const move=botMove(s.board);if(!move)break;const before=position(s.board).cells;s.board=play(s.board,move)!;replay.push({...move,before,after:position(s.board).cells});}
        const after=position(s.board);s.selected=after.forced;if(after.end)s.stage='finished';s.version++;
      } else {await c.update(await this.render(s));return;}
    } else {await c.update(await this.render(s));return;}
    await this.commit(c,s,await this.render(s,replay));
  }
}
