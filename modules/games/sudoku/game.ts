import {refreshMemberNames} from '../member-names.js';
import type {InteractionContext} from '../../command-context.js';
import {renderEmbed} from '../../shared/render-card.js';
import {readJson,writeJson} from '@pulchra/standard-library/storage';
import {GameBoardEmbed} from './board.embed.js';
import {boardPresentation} from './board.presentation.js';
import {artwork} from './artwork.js';
import {initialBoard,conflicts,enter,complete,type Board} from './rules.js';
type Session={kind:string;id:string;community:string;channel:string;privatePost:string;publicPost:null;mode:'solo';
  x:{id:string;name:string};o:null;board:Board;selected:number;stage:'playing'|'finished';version:number;
  last?:{id:string;html:string}};
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)&&!/^0+$/.test(id);
export class SudokuGame {
  readonly id='sudoku';readonly title='Sudoku';readonly singlePlayerOnly=true;readonly artwork=artwork;
  private locks=new Map<string,Promise<void>>();
  constructor(private readonly directory:URL){}
  private file(community:string,id:string){return new URL(`${community}/${id}.json`,this.directory);}
  private render(s:Session){
    const invalid=new Set(conflicts(s.board.cells)),done=s.stage==='finished';
    return renderEmbed(GameBoardEmbed,{game:s.id,version:s.version,player:s.x,selected:s.selected,done,
      progress:`${s.board.cells.filter(Boolean).length}/81`,
      hint:done?'Puzzle solved!':invalid.size?'Conflicting numbers are highlighted. Change or erase them.':s.selected<0?'Select an empty cell, then choose a number.':'Fill each row, column and box with 1–9.',
      presentation:boardPresentation(s.selected,s.selected>=0&&!done),
      cells:s.board.cells.map((value,index)=>{
        const given=!!s.board.given[index];
        const attributes:Record<string,string>={'data-value':String(value)};
        if(given)attributes['data-given']='true';
        if(given||done)attributes.disabled='disabled';
        if(index===s.selected)attributes['data-selected']='true';
        if(invalid.has(index))attributes['data-conflict']='true';
        if(index%9===2||index%9===5)attributes['data-right']='true';
        if(Math.floor(index/9)===2||Math.floor(index/9)===5)attributes['data-bottom']='true';
        return {index,attributes,label:`Row ${Math.floor(index/9)+1}, column ${index%9+1}: ${value||'empty'}${given?', clue':''}`};
      })});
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
        x:{id:c.userId,name:[...name].slice(0,24).join('')},o:null,board:initialBoard(),selected:-1,stage:'playing',version:0};
    }else{
      if(await refreshMemberNames(c.client,[s.x],24))await writeJson(this.file(s.community,s.id),s);
      if(c.options.version!==s.version){await c.update(await this.render(s));return;}
      if(c.options.step==='new'){s.board=initialBoard();s.selected=-1;s.stage='playing';}
      else if(s.stage==='playing'&&c.options.step==='move'&&typeof c.options.cell==='number'&&Number.isInteger(c.options.cell)&&c.options.cell>=0&&c.options.cell<81&&!s.board.given[c.options.cell])s.selected=c.options.cell;
      else if(s.stage==='playing'&&c.options.step==='number'&&typeof c.options.value==='number'){
        const board=enter(s.board,s.selected,c.options.value);if(!board){await c.update(await this.render(s));return;}
        s.board=board;if(complete(board)){s.stage='finished';s.selected=-1;}
      }else{await c.update(await this.render(s));return;}
      s.version++;
    }
    const html=await this.render(s);s.last={id:c.id,html};await writeJson(this.file(s.community,s.id),s);await c.update(html);
  }
}
