import {lobbyOperationId} from '../lobby-operation.js';
import {refreshMemberNames} from '../member-names.js';
import type {InteractionContext, CommandContext, CommandClient} from '../../command-context.js';
import {renderEmbed} from '../../shared/render-card.js';
import {readJson,writeJson,listJsonFiles} from '@pulchra/standard-library/storage';
import {GameBoardEmbed} from './board.embed.js';
import {boardPresentation} from './board.presentation.js';
import {artwork} from './artwork.js';
import {replayPresentation} from '../replay.js';
import {initialBoard,placeShip,randomFleet,fire,botShot,shotResult,shipLengths,shipNames,nextShip,fleetReady,other,coordinate,type Board,type Side} from './rules.js';
type Player={id:string;name:string};
type Setup={ready:boolean;vertical:boolean;rev:number;selected?:number};
type Session={kind:string;id:string;community:string;channel:string;privatePost:string;publicPost:string|null;
  x:Player;o:Player|null;mode:'bot'|'human';stage:'lobby'|'setup'|'playing'|'finished';board:Board;prep:Record<Side,Setup>;version:number;
  entries:Record<string,{side:Side;html:string;post:string|null}>;
  last?:{id:string;source:string;actor:string;html:string}};
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)&&!/^0+$/.test(id);
export class BattleshipGame {
  readonly id='battleship';readonly title='Battleship';readonly artwork=artwork;
  private locks=new Map<string,Promise<void>>();
  constructor(private readonly directory:URL){}
  private file(community:string,game:string){
    if(!validId(community)||!validId(game))throw new Error('Invalid game identity.');
    return new URL(`${community}/${game}.json`,this.directory);
  }
  private async locked(key:string,work:()=>Promise<void>){
    const task=(this.locks.get(key)??Promise.resolve()).catch(()=>{}).then(work);
    this.locks.set(key,task);try{await task;}finally{if(this.locks.get(key)===task)this.locks.delete(key);}
  }
  private async player(client:CommandClient,id:string):Promise<Player>{
    let name:string;try{name=await client.member.getName(id);}catch{name=`Player ${id.slice(0,6)}`;}
    return {id,name:[...name].slice(0,48).join('')};
  }
  private async read(client:CommandClient,channel:string,game:string){
    const s=await readJson(this.file(client.communityId,game)) as Session|undefined;
    return s?.kind===this.id&&s.id===game&&s.community===client.communityId&&s.channel===channel?s:undefined;
  }
  private async save(s:Session){await writeJson(this.file(s.community,s.id),s);}
  private name(s:Session,side:Side){return side==='w'?s.x.name:s.o?.name??'Opponent';}
  private actor(s:Session,side:Side){return side==='w'?s.x.id:s.o?.id;}
  private render(s:Session,privateSide?:Side,own=false,notice='',replay=false){
    const privateBoard=privateSide!==undefined;
    const setup=privateBoard&&!s.prep[privateSide].ready;
    own=setup||privateBoard&&(s.mode==='human'||own);
    const side=own?privateSide!:s.board.turn,target=own?side:other(side);
    const fleet=s.board.fleets[target],shots=s.board.shots[other(target)];
    const selected=setup?s.prep[side].selected??Math.max(0,nextShip(fleet)):0;
    const vertical=setup&&s.prep[side].vertical;
    const battle=s.stage==='playing'&&!own&&(!privateBoard||s.mode==='bot');
    const shot=replay?s.board.last.at(-1):undefined;
    // Replay only the public shot projection, never unhit fleet positions.
    const replayCells=shot?[{index:shot.cell,row:'ABCDEFGHIJ'[Math.floor(shot.cell/10)],state:shot.result}]:[];
    const players=([s.x,s.o] as const).map((p,i)=>{
      const side:Side=i?'b':'w';
      const sunk=s.board.fleets[side].filter(ship=>ship.length&&ship.every(cell=>s.board.shots[other(side)].includes(cell))).length;
      return {id:p?.id??'',name:p?.name??'Waiting for player',side,active:s.stage==='playing'&&side===s.board.turn,
        note:s.board.winner===side?'Winner':s.stage==='lobby'||s.stage==='setup'?s.prep[side].ready?'Fleet ready':'Placing ships':`${5-sunk} ships afloat`};
    });
    const heading=setup?`Place ${shipNames[selected]} (${shipLengths[selected]} cells)`:
      own?'Your fleet':`${this.name(s,side)} targets ${this.name(s,target)}’s waters`;
    const winnerId=!setup&&s.board.winner?this.actor(s,s.board.winner):'';
    const recentShots=!setup&&!s.board.winner&&!(own&&s.mode==='human')?s.board.last.map(shot=>({
      memberId:this.actor(s,shot.side)!,text:`: ${coordinate(shot.cell)} ${shot.result==='sunk'?`sank ${shot.ship}`:shot.result}`,
    })):[];
    const hint=setup?'Choose a ship, then a cell. Select placed ships to move them.':s.board.winner?' wins!':
      own&&s.mode==='human'?'Fleet ready. Play on the shared card; Refresh shows new attacks.':recentShots.length?'':'Choose a cell to fire. Sink all five ships to win.';
    return renderEmbed(GameBoardEmbed,{game:s.id,stage:privateBoard&&s.stage==='lobby'?'setup':s.stage,
      version:setup?s.prep[side].rev:s.version,phase:setup?'setup':'battle',privateBoard,setup,ready:privateBoard&&s.prep[privateSide].ready,
      vertical,canReady:setup&&fleetReady(fleet),canRemove:setup&&!!fleet[selected]?.length,bot:s.mode==='bot',own,
      ships:setup?shipNames.map((name,index)=>({index,name,length:String(shipLengths[index]),selected:index===selected,placed:!!fleet[index]?.length,label:`${name}, ${shipLengths[index]} cells, ${fleet[index]?.length?'placed':'unplaced'}`})):[],
      heading,hint,notice,players,winnerId,recentShots,attackerId:this.actor(s,side),targetId:this.actor(s,target),
      replayMemberId:shot?this.actor(s,shot.side):'',replayText:shot?`: ${coordinate(shot.cell)} ${shot.result}`:'',
      replay:shot?`${s.id}:${s.version}`:'',replayCells,
      replayCaption:shot?`${this.name(s,shot.side)}: ${coordinate(shot.cell)} ${shot.result}`:'',
      presentation:replayPresentation(boardPresentation(s.board.turn,battle,setup?{length:shipLengths[selected],vertical}:undefined,!!shot),s.version,shot?[
        {selector:'#naval-replay',from:{opacity:'1'},to:{opacity:'0'},delay:950,duration:300},
        {selector:`#replay-shot-${shot.cell}`,from:{'background-color':'#ffe0a366'},to:{'background-color':'#ffe0a311'},duration:900,styles:{'grid-column':String(shot.cell%10+1),'grid-row':String(Math.floor(shot.cell/10)+1)}},
        {selector:`#replay-shot-${shot.cell}::after`,from:{opacity:'0',transform:'scale(2)'},to:{opacity:'1',transform:'scale(1)'},duration:650,styles:{'background-color':'#ffe0a322','box-shadow':'inset 0 0 0 1px #ffe0a3'}},
      ]:[]),
      cells:Array.from({length:100},(_,index)=>{
        // The public/target projection contains only resolved shots. Hidden fleet
        // positions never enter attributes, labels, presentation rules or arguments.
        const state=shots.includes(index)?shotResult(fleet,shots,index).result:own&&fleet.some(ship=>ship.includes(index))?'ship':'water';
        const valid=setup&&!!placeShip(fleet,index,vertical,selected);
        const placed=fleet.findIndex(ship=>ship.includes(index));
        const disabled=setup?false:!battle||shots.includes(index);
        const label=setup?`${coordinate(index)}: ${placed>=0?shipNames[placed]:valid?'place '+shipNames[selected]:'cannot place here'}`:`${coordinate(index)}: ${state}`;
        return {index,row:'ABCDEFGHIJ'[Math.floor(index/10)],state,label,disabled,
          attributes:{'data-state':state,...(disabled?{disabled:'disabled'}:{}),...(setup?{'data-valid':valid?'true':'false',...(placed===selected?{'data-selected':'true'}:{}),'data-room':String(Math.min(shipLengths[selected],10-(vertical?Math.floor(index/10):index%10)))}:{})}};
      })});
  }
  // Command replies create private rows. The receipt is the source identity of
  // that row; callbacks must match it before we render any private ship positions.
  async openPrivate(c:CommandContext):Promise<boolean>{
    if(!c.source||!validId(c.source.post_id)||!validId(c.client.communityId))return false;
    // Native command delivery identifies the signed card that was clicked.
    // Find its saved match without exposing a slash option or keeping an index.
    for(const file of await listJsonFiles(new URL(`${c.client.communityId}/`,this.directory))){
      const s=await readJson(file) as Session|undefined;
      if(s?.kind===this.id&&s.community===c.client.communityId&&s.channel===c.channelId&&s.publicPost===c.source.post_id){
        await this.openMatch(c,s.id);return true;
      }
    }
    return false;
  }
  private async openMatch(c:CommandContext,game:string){
    if(!validId(game)){await c.replyPrivate('Game unavailable. Open /games to start again.');return;}
    await this.locked(`${c.client.communityId}:${game}`,async()=>{
      const s=await this.read(c.client,c.channelId,game);
      if(!s||s.publicPost!==c.source?.post_id||s.mode!=='human'||c.userId===c.client.authorId){await c.replyPrivate('This game is unavailable.');return;}
      let side:Side;
      if(c.userId===s.x.id)side='w';
      else if(c.userId===s.o?.id)side='b';
      else if(!s.o){side='b';s.o=await this.player(c.client,c.userId);s.stage='setup';s.version++;}
      else {await c.replyPrivate('This match already has two players.');return;}
      s.entries[c.id]??={side,post:null,html:await renderEmbed(GameBoardEmbed,{stage:'entry',game:s.id})};
      const entry=s.entries[c.id];
      if(entry.side!==side)return;
      await this.save(s);
      const receipt=await c.replyPrivate({text:'Your private Battleship board.',embedHtml:entry.html});
      entry.post=receipt.id;await this.save(s);
    });
  }
  private async commit(c:InteractionContext,s:Session,html:string){
    s.last={id:c.id,source:c.source.post_id,actor:c.userId,html};await this.save(s);await c.update(html);
  }
  async interact(c:InteractionContext){
    const game=c.options.step==='select'?c.id:c.options.game;if(!validId(game))return;
    await this.locked(`${c.client.communityId}:${game}`,()=>this.handle(c,game));
  }
  private async handle(c:InteractionContext,game:string){
    let s=await this.read(c.client,c.channelId,game);
    if(s?.last?.id===c.id&&s.last.source===c.source.post_id&&s.last.actor===c.userId){await c.update(s.last.html);return;}
    const step=c.options.step;
    if(step==='select'&&!s){
      const mode=c.options.mode;if(mode!=='bot'&&mode!=='human')return;
      if(mode==='human'&&!await c.client.permission.can('sendEmbed')){await c.update('<div><p>I need permission to post a lobby in this channel.</p></div>');return;}
      const board=initialBoard();if(mode==='bot')board.fleets.b=randomFleet();
      s={kind:this.id,id:game,community:c.client.communityId,channel:c.channelId,privatePost:c.source.post_id,publicPost:null,
        x:await this.player(c.client,c.userId),o:mode==='bot'?{id:c.client.authorId,name:'Morsbot'}:null,mode,stage:mode==='bot'?'setup':'lobby',board,
        prep:{w:{ready:false,vertical:false,rev:0,selected:0},b:{ready:mode==='bot',vertical:false,rev:0,selected:0}},version:0,entries:{}};
      if(mode==='human'){const receipt=await c.client.message.sendEmbed(await this.render(s),{operationId:await lobbyOperationId(c.id)});s.publicPost=receipt.id;}
      await this.commit(c,s,await this.render(s,'w'));return;
    }
    if(!s)return;
    const entry=Object.values(s.entries).find(entry=>entry.post===c.source.post_id);
    const privateSide:Side|undefined=c.source.post_id===s.privatePost?'w':entry?.side;
    if(privateSide!==undefined&&this.actor(s,privateSide)!==c.userId)return;
    if(privateSide===undefined&&c.source.post_id!==s.publicPost)return;
    if(await refreshMemberNames(c.client,[s.x,s.o]))await this.save(s);
    const setup=privateSide!==undefined&&!s.prep[privateSide].ready;
    let replay=false;
    const render=(notice='')=>this.render(s!,privateSide,step==='fleet',notice,replay);
    if(['open','refresh','fleet','target'].includes(String(step))){await c.update(await render());return;}
    const phase=setup?'setup':'battle',version=setup?s.prep[privateSide!].rev:s.version;
    if(c.options.version!==version||c.options.phase!==phase && !(setup&&['rotate','undo','ready'].includes(String(step)))){
      await c.update(await render());return;
    }
    if(setup){
      const side=privateSide!,prep=s.prep[side];
      prep.selected??=Math.max(0,nextShip(s.board.fleets[side]));
      if(step==='rotate')prep.vertical=!prep.vertical;
      else if(step==='ship'&&typeof c.options.ship==='number'&&Number.isInteger(c.options.ship)&&c.options.ship>=0&&c.options.ship<5){
        prep.selected=c.options.ship;
        const cells=s.board.fleets[side][prep.selected];if(cells?.length)prep.vertical=cells[1]-cells[0]===10;
      }
      else if(step==='remove'&&s.board.fleets[side][prep.selected]?.length)s.board.fleets[side][prep.selected]=[];
      else if(step==='ready'&&fleetReady(s.board.fleets[side]))prep.ready=true;
      else if(step==='move'&&typeof c.options.cell==='number'){
        const occupied=s.board.fleets[side].findIndex(ship=>ship.includes(c.options.cell as number));
        if(occupied>=0&&occupied!==prep.selected){
          prep.selected=occupied;const cells=s.board.fleets[side][occupied];prep.vertical=cells[1]-cells[0]===10;
        }else{
          const fleet=placeShip(s.board.fleets[side],c.options.cell,prep.vertical,prep.selected);
          if(!fleet){await c.update(await render('Cannot place here. Choose clear cells within the grid.'));return;}
          s.board.fleets[side]=fleet;
          const next=nextShip(fleet);if(next>=0)prep.selected=next;
        }
      } else {await c.update(await render());return;}
      prep.rev++;s.version++;
      if(s.prep.w.ready&&s.prep.b.ready)s.stage='playing';
    } else if(s.stage==='playing'&&step==='move'&&(s.mode==='bot'?privateSide==='w':privateSide===undefined)){
      if(this.actor(s,s.board.turn)!==c.userId){await c.update(await render());return;}
      const next=typeof c.options.cell==='number'?fire(s.board,c.options.cell):null;
      if(!next){await c.update(await render());return;}
      replay=true;
      s.board=next;
      if(s.mode==='bot'&&!s.board.winner){
        const shots=s.board.shots.b.map(cell=>shotResult(s!.board.fleets.w,s!.board.shots.b,cell));
        const cell=botShot(shots);if(cell!==null){const response=fire(s.board,cell)!;response.last=[...s.board.last,...response.last];s.board=response;}
      }
      if(s.board.winner)s.stage='finished';s.version++;
    } else {await c.update(await render());return;}
    await this.commit(c,s,await render());
  }
}
