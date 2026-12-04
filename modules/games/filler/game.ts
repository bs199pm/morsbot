import {lobbyOperationId} from '../lobby-operation.js';
import {refreshMemberNames} from '../member-names.js';
import type {InteractionContext, CommandClient} from '../../command-context.js';
import {renderEmbed} from '../../shared/render-card.js';
import {readJson,writeJson} from '@pulchra/standard-library/storage';
import {GameBoardEmbed} from './board.embed.js';
import {boardPresentation} from './board.presentation.js';
import {artwork} from './artwork.js';
import {initialBoard,position,play,botMove,palette,columns,type Board} from './rules.js';
import {replayPresentation} from '../replay.js';

type Player={id:string;name:string};
type Session={kind:string;id:string;community:string;channel:string;privatePost:string;publicPost:string|null;
  x:Player;o:Player|null;mode:'bot'|'human';stage:'lobby'|'playing'|'finished';board:Board;version:number;
  last?:{id:string;source:string;actor:string;html:string}};
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)&&!/^0+$/.test(id);

export class FillerGame{
  readonly id='filler';readonly title='Filler';readonly artwork=artwork;
  private locks=new Map<string,Promise<void>>();
  constructor(private readonly directory:URL){}
  private file(community:string,game:string){
    if(!validId(community)||!validId(game))throw new Error('Invalid game identity.');
    return new URL(`${community}/${game}.json`,this.directory);
  }
  private async player(client:CommandClient,id:string):Promise<Player>{
    let name:string;try{name=await client.member.getName(id);}catch{name=`Player ${id.slice(0,6)}`;}
    return {id,name:[...name].slice(0,24).join('')};
  }
  private render(s:Session,before?:Board){
    const p=position(s.board),playing=s.stage==='playing';
    const previews=playing?p.moves.map(color=>({color,board:play(s.board,color)!})):[];
    const players=[s.x,s.o].map((player,side)=>({id:player?.id??'',name:player?.name??'Waiting for player',side,
      active:playing&&s.board.turn===side,note:p.end===side?'Winner':p.end==='draw'?'Draw':`Player ${side+1}`,score:String(p.scores[side])}));
    return renderEmbed(GameBoardEmbed,{game:s.id,version:s.version,stage:s.stage,players,
      winnerId:p.end!==null && p.end!=='draw'?players[p.end].id:'',
      hint:p.end==='draw'?'Draw — 28 tiles each.':p.end!==null?' wins! Open /games to play again.':'Choose a color to capture touching tiles. Most tiles wins.',
      replay:before?`${s.id}:${s.version}`:'',
      previous:before?before.cells.map((color,index)=>({color,owner:before.owners[index]===null?'':String(before.owners[index])})):[],
      presentation:replayPresentation(boardPresentation(previews),s.version,before?[{selector:'#filler-previous',from:{opacity:'1'},to:{opacity:'0'},duration:900}]:[]),
      cells:s.board.cells.map((color,index)=>({index,color,owner:s.board.owners[index]===null?'':String(s.board.owners[index]),
        recent:before?.owners[index]===null&&s.board.owners[index]!==null?'recent':'steady',
        capture:previews.some(preview=>preview.color===color&&s.board.owners[index]===null&&preview.board.owners[index]!==null)?String(color):'',
        label:`Row ${Math.floor(index/columns)+1}, column ${index%columns+1}: ${palette[color].name}, ${s.board.owners[index]===null?'unclaimed':'player '+(s.board.owners[index]!+1)}`})),
      colors:palette.map((color,index)=>({index,name:color.name,disabled:!playing||!p.moves.includes(index),
        label:`${color.name}${s.board.colors.includes(index)?' — in use':!playing?' — game over':''}`})),
    });
  }
  private posted(){return renderEmbed(GameBoardEmbed,{stage:'posted'});}
  private async commit(c:InteractionContext,s:Session,html:string){
    s.last={id:c.id,source:c.source.post_id,actor:c.userId,html};
    await writeJson(this.file(s.community,s.id),s);await c.update(html);
  }
  async interact(c:InteractionContext){
    const game=c.options.step==='select'?c.id:c.options.game;if(!validId(game))return;
    const key=`${c.client.communityId}:${game}`;
    const task=(this.locks.get(key)??Promise.resolve()).catch(()=>{}).then(()=>this.handle(c,game));
    this.locks.set(key,task);try{await task;}finally{if(this.locks.get(key)===task)this.locks.delete(key);}
  }
  private async handle(c:InteractionContext,game:string){
    let s=await readJson(this.file(c.client.communityId,game)) as Session|undefined;
    if(s&&(s.kind!==this.id||s.community!==c.client.communityId||s.channel!==c.channelId||s.id!==game))return;
    if(s?.last?.id===c.id&&s.last.source===c.source.post_id&&s.last.actor===c.userId){await c.update(s.last.html);return;}
    const step=c.options.step;
    let replay:Board|undefined;
    if(step==='select'&&!s){
      const mode=c.options.mode;if(mode!=='bot'&&mode!=='human')return;
      if(mode==='human'&&!await c.client.permission.can('sendEmbed')){await c.update('<div><p>I need permission to post a lobby in this channel. Open /games after access is restored.</p></div>');return;}
      s={kind:this.id,id:game,community:c.client.communityId,channel:c.channelId,privatePost:c.source.post_id,publicPost:null,
        x:await this.player(c.client,c.userId),o:mode==='bot'?{id:c.client.authorId,name:'Morsbot'}:null,mode,stage:mode==='bot'?'playing':'lobby',board:initialBoard(),version:0};
      if(mode==='human'){const receipt=await c.client.message.sendEmbed(await this.render(s),{operationId:await lobbyOperationId(c.id)});s.publicPost=receipt.id;}
      await this.commit(c,s,mode==='human'?await this.posted():await this.render(s));return;
    }
    if(!s){await c.update('<div><p>Game unavailable. Open /games to start again.</p></div>');return;}
    if(s.publicPost&&c.source.post_id===s.privatePost&&c.userId===s.x.id){await c.update(await this.posted());return;}
    if(c.source.post_id!==(s.publicPost??s.privatePost))return;
    if(await refreshMemberNames(c.client,[s.x,s.o],24))await writeJson(this.file(s.community,s.id),s);
    if(c.options.version!==s.version){await c.update(await this.render(s));return;}
    if(s.stage==='lobby'&&step==='join'&&c.userId!==s.x.id&&c.userId!==c.client.authorId){
      s.o=await this.player(c.client,c.userId);s.stage='playing';s.version++;
    }else if(s.stage==='playing'&&step==='move'){
      const actor=s.board.turn===0?s.x.id:s.o?.id;
      if(c.userId!==actor){await c.update(await this.render(s));return;}
      const next=typeof c.options.color==='number'?play(s.board,c.options.color):null;
      if(!next){await c.update(await this.render(s));return;}
      if(s.mode==='human')replay=s.board;
      s.board=next;
      if(s.mode==='bot'&&position(s.board).end===null){const color=botMove(s.board);if(color!==null){replay=s.board;s.board=play(s.board,color)!;}}
      if(position(s.board).end!==null)s.stage='finished';s.version++;
    }else{await c.update(await this.render(s));return;}
    await this.commit(c,s,await this.render(s,replay));
  }
}
