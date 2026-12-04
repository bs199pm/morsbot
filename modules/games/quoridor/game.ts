import {lobbyOperationId} from '../lobby-operation.js';
import {refreshMemberNames} from '../member-names.js';
import type {InteractionContext, CommandClient} from '../../command-context.js';
import {renderEmbed} from '../../shared/render-card.js';
import {readJson,writeJson} from '@pulchra/standard-library/storage';
import {GameBoardEmbed} from './board.embed.js';
import {boardPresentation} from './board.presentation.js';
import {artwork} from './artwork.js';
import {initialBoard,legalMoves,canPlaceWall,play,botMove,winner,type Board,type Orientation,type Move} from './rules.js';

type Player={id:string;name:string};
type Session={kind:string;id:string;community:string;channel:string;privatePost:string;publicPost:string|null;
  x:Player;o:Player|null;mode:'bot'|'human';stage:'lobby'|'playing'|'finished';board:Board;tool:'move'|Orientation;version:number;
  last?:{id:string;source:string;actor:string;html:string}};
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)&&!/^0+$/.test(id);
export class QuoridorGame{
  readonly id='quoridor';readonly title='Quoridor';readonly artwork=artwork;
  private locks=new Map<string,Promise<void>>();
  constructor(private readonly directory:URL){}
  private file(community:string,game:string){return new URL(`${community}/${game}.json`,this.directory);}
  private async player(client:CommandClient,id:string):Promise<Player>{
    let name:string;try{name=await client.member.getName(id);}catch{name=`Player ${id.slice(0,6)}`;}
    return {id,name:[...name].slice(0,24).join('')};
  }
  private render(s:Session){
    const end=winner(s.board),playing=s.stage==='playing',moves=playing&&s.tool==='move'?legalMoves(s.board):[];
    const players=[s.x,s.o].map((player,side)=>({id:player?.id??'',name:player?.name??'Waiting for player',side,
      active:playing&&s.board.turn===side,note:end===side?'Winner':`${s.board.remaining[side]} walls`}));
    return renderEmbed(GameBoardEmbed,{game:s.id,version:s.version,stage:s.stage,players,tool:s.tool,
      winnerId:end!==null?players[end].id:'',
      result:end!==null?' wins! Open /games to play again.':'',
      presentation:boardPresentation(s.tool,s.board.turn),
      cells:Array.from({length:81},(_,index)=>{
        const pawn=s.board.pawns.indexOf(index),target=moves.includes(index),r=Math.floor(index/9),c=index%9;
        const goalSide=r===0?0:r===8?1:null;
        return {index,className:`sq r${r} c${c}${pawn>=0?' p'+pawn:''}${goalSide!==null?' goal'+goalSide:''}${target?' target':''}`,target,
          symbol:pawn>=0?'●':'',label:`${String.fromCharCode(65+c)}${r+1}${pawn>=0?': '+players[pawn].name:target?': move here':': empty'}${goalSide!==null?', '+players[goalSide].name+' goal':''}`};
      }),
      walls:s.board.walls.map(wall=>({className:`wall ${wall.orientation} r${wall.row} c${wall.col}${wall.owner!==undefined?' p'+wall.owner:''}`,label:`${wall.orientation==='h'?'Horizontal':'Vertical'} wall at ${String.fromCharCode(65+wall.col)}${wall.row+1}${wall.owner!==undefined?', placed by '+players[wall.owner].name:''}`})),
      slots:playing&&s.tool!=='move'?Array.from({length:64},(_,index)=>{
        const row=Math.floor(index/8),col=index%8,legal=canPlaceWall(s.board,{row,col,orientation:s.tool as Orientation});
        return {index,legal,className:`wall-slot wr${row} wc${col}`,
          label:`${legal?'Place':'Unavailable'} ${s.tool==='h'?'horizontal':'vertical'} wall at ${String.fromCharCode(65+col)}${row+1}`};
      }):[],
      tools:[{id:'move',label:'Move',disabled:false},{id:'h',label:'Horizontal',disabled:s.board.remaining[s.board.turn]===0},{id:'v',label:'Vertical',disabled:s.board.remaining[s.board.turn]===0}],
    });
  }
  private posted(){return renderEmbed(GameBoardEmbed,{stage:'posted'});}
  private async commit(c:InteractionContext,s:Session,html:string){
    s.last={id:c.id,source:c.source.post_id,actor:c.userId,html};
    await writeJson(this.file(s.community,s.id),s);await c.update(html);
  }
  async interact(c:InteractionContext){
    const game=c.options.step==='select'?c.id:c.options.game;if(!validId(game)||!validId(c.client.communityId))return;
    const key=`${c.client.communityId}:${game}`;
    const task=(this.locks.get(key)??Promise.resolve()).catch(()=>{}).then(()=>this.handle(c,game));
    this.locks.set(key,task);try{await task;}finally{if(this.locks.get(key)===task)this.locks.delete(key);}
  }
  private async handle(c:InteractionContext,game:string){
    let s=await readJson(this.file(c.client.communityId,game)) as Session|undefined;
    if(s&&(s.kind!==this.id||s.community!==c.client.communityId||s.channel!==c.channelId||s.id!==game))return;
    if(s?.last?.id===c.id&&s.last.source===c.source.post_id&&s.last.actor===c.userId){await c.update(s.last.html);return;}
    const step=c.options.step;
    if(step==='select'&&!s){
      const mode=c.options.mode;if(mode!=='bot'&&mode!=='human')return;
      if(mode==='human'&&!await c.client.permission.can('sendEmbed')){await c.update('<div><p>I need permission to post a lobby in this channel. Open /games after access is restored.</p></div>');return;}
      s={kind:this.id,id:game,community:c.client.communityId,channel:c.channelId,privatePost:c.source.post_id,publicPost:null,
        x:await this.player(c.client,c.userId),o:mode==='bot'?{id:c.client.authorId,name:'Morsbot'}:null,mode,stage:mode==='bot'?'playing':'lobby',board:initialBoard(),tool:'move',version:0};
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
    }else if(s.stage==='playing'){
      if(c.userId!==(s.board.turn===0?s.x.id:s.o?.id)){await c.update(await this.render(s));return;}
      if(step==='tool'&&(c.options.tool==='move'||c.options.tool==='h'||c.options.tool==='v')&&(c.options.tool==='move'||s.board.remaining[s.board.turn]>0))s.tool=c.options.tool;
      else{
        const cell=c.options.cell;
        let move:Move|undefined;
        if(step==='move'&&s.tool==='move'&&typeof cell==='number')move={kind:'move',cell};
        if(step==='wall'&&s.tool!=='move'&&typeof cell==='number'&&Number.isInteger(cell)&&cell>=0&&cell<64)move={kind:'wall',wall:{row:Math.floor(cell/8),col:cell%8,orientation:s.tool}};
        const next=move?play(s.board,move):null;
        if(!next){await c.update(await this.render(s));return;}
        s.board=next;s.tool='move';
        if(s.mode==='bot'&&winner(s.board)===null){const response=botMove(s.board);if(response)s.board=play(s.board,response)!;}
        if(winner(s.board)!==null)s.stage='finished';
      }
      s.version++;
    }else{await c.update(await this.render(s));return;}
    await this.commit(c,s,await this.render(s));
  }
}
