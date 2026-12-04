import {refreshMemberNames} from '../member-names.js';
import type {InteractionContext} from '../../command-context.js';
import {renderEmbed} from '../../shared/render-card.js';
import {readJson,writeJson} from '@pulchra/standard-library/storage';
import {GameBoardEmbed} from './board.embed.js';
import {boardPresentation} from './board.presentation.js';
import {artwork} from './artwork.js';
import {initialBoard,slide,move,over,directions,type Board,type Direction} from './rules.js';
type Session={kind:string;id:string;community:string;channel:string;privatePost:string;publicPost:null;mode:'solo';
  x:{id:string;name:string};o:null;board:Board;continued:boolean;stage:'playing'|'won'|'finished';version:number;
  last?:{id:string;html:string}};
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)&&!/^0+$/.test(id);
export class TwentyFortyEightGame {
  readonly id='twenty_forty_eight';readonly title='2048';readonly singlePlayerOnly=true;readonly artwork=artwork;
  private locks=new Map<string,Promise<void>>();
  constructor(private readonly directory:URL){}
  private file(community:string,id:string){return new URL(`${community}/${id}.json`,this.directory);}
  private render(s:Session){
    const previews=s.stage==='playing'?directions.flatMap(direction=>{const board=slide(s.board,direction);return board?[{direction,board}]:[];}):[];
    const symbols={up:'\u2191',left:'\u2190',down:'\u2193',right:'\u2192'};
    return renderEmbed(GameBoardEmbed,{game:s.id,version:s.version,player:s.x,score:s.board.score,won:s.stage==='won',
      hint:s.stage==='won'?'You reached 2048!':s.stage==='finished'?'No moves left. Start a new game to try again.':'Use the arrows to slide. Merge matching tiles to reach 2048.',
      presentation:boardPresentation(previews),cells:s.board.cells.map((value,index)=>({index,value:value?String(value):'',label:`Row ${Math.floor(index/4)+1}, column ${index%4+1}: ${value||'empty'}`})),
      controls:directions.map(direction=>({direction,symbol:symbols[direction],label:`Move ${direction}`,disabled:!previews.some(p=>p.direction===direction)}))});
  }
  async interact(c:InteractionContext){
    const game=c.options.step==='select'?c.id:c.options.game;
    if(!validId(game)||!validId(c.client.communityId))return;
    const key=`${c.client.communityId}:${game}`;
    const task=(this.locks.get(key)??Promise.resolve()).catch(()=>{}).then(()=>this.handle(c,game));
    this.locks.set(key,task);try{await task;}finally{if(this.locks.get(key)===task)this.locks.delete(key);}
  }
  private async handle(c:InteractionContext,game:string){
    let s=await readJson(this.file(c.client.communityId,game)) as Session|undefined;
    if(s&&(s.kind!==this.id||s.id!==game||s.community!==c.client.communityId||s.channel!==c.channelId||s.privatePost!==c.source.post_id||s.x.id!==c.userId))return;
    if(s?.last?.id===c.id){await c.update(s.last.html);return;}
    if(!s){
      if(c.options.step!=='select'||c.options.mode!=='solo')return;
      let name:string;try{name=await c.client.member.getName(c.userId);}catch{name=`Player ${c.userId.slice(0,6)}`;}
      s={kind:this.id,id:game,community:c.client.communityId,channel:c.channelId,privatePost:c.source.post_id,publicPost:null,mode:'solo',
        x:{id:c.userId,name:[...name].slice(0,24).join('')},o:null,board:initialBoard(),continued:false,stage:'playing',version:0};
    }else{
      if(await refreshMemberNames(c.client,[s.x],24))await writeJson(this.file(s.community,s.id),s);
      if(c.options.version!==s.version){await c.update(await this.render(s));return;}
      if(c.options.step==='new'){s.board=initialBoard();s.continued=false;s.stage='playing';}
      else if(c.options.step==='continue'&&s.stage==='won'){s.continued=true;s.stage=over(s.board)?'finished':'playing';}
      else if(c.options.step==='move'&&s.stage==='playing'&&directions.includes(c.options.direction as Direction)){
        const board=move(s.board,c.options.direction as Direction);if(!board){await c.update(await this.render(s));return;}
        s.board=board;s.stage=over(board)?'finished':!s.continued&&board.cells.some(value=>value>=2048)?'won':'playing';
      }else{await c.update(await this.render(s));return;}
      s.version++;
    }
    const html=await this.render(s);s.last={id:c.id,html};await writeJson(this.file(s.community,s.id),s);await c.update(html);
  }
}
