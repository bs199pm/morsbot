import type {InteractionContext} from '../../command-context.js';
import {renderEmbed} from '../../shared/render-card.js';
import {readJson,writeJson} from '@pulchra/standard-library/storage';
import type {GameStartOption} from '../registration.js';
import {GameBoardEmbed} from './board.embed.js';
import {boardPresentation} from './board.presentation.js';
import {artwork} from './artwork.js';
import {chooseAnswer,isWordLength,parseGuess,scoreGuess,letterMarks,maxGuesses,type WordLength} from './rules.js';

type Session={kind:string;id:string;community:string;channel:string;privatePost:string;publicPost:null;mode:'solo';
  x:{id:string;name:string};o:null;length:WordLength;answer:string;guesses:string[];stage:'playing'|'won'|'lost';version:number;
  last?:{id:string;html:string}};
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)&&!/^0+$/.test(id);
const descriptions:Record<string,string>={correct:'right spot',present:'wrong spot',absent:'absent',empty:'empty',unused:'not guessed'};
export class WordleGame {
  readonly id='wordle';readonly title='Wordle';readonly singlePlayerOnly=true;readonly artwork=artwork;
  readonly startOptions:readonly GameStartOption[]=[4,5,6].map(length=>({label:String(length),description:`Play ${length}-letter Wordle`,args:{step:'select',mode:'solo',length}}));
  private locks=new Map<string,Promise<void>>();
  constructor(private readonly directory:URL){}
  private file(community:string,id:string){return new URL(`${community}/${id}.json`,this.directory);}
  private render(s:Session,error?:string){
    const marks=s.guesses.map(guess=>scoreGuess(s.answer,guess)),keys=letterMarks(s.answer,s.guesses);
    return renderEmbed(GameBoardEmbed,{game:s.id,version:s.version,length:s.length,done:s.stage!=='playing',
      inputId:`guess-${s.version}-${s.guesses.length}`,
      hint:error??(s.stage==='won'?`Solved in ${s.guesses.length}/6!`:s.stage==='lost'?`The word was ${s.answer.toUpperCase()}.`:''),
      presentation:boardPresentation(s.length,s.guesses.length),
      cells:Array.from({length:maxGuesses*s.length},(_,index)=>{
        const row=Math.floor(index/s.length),column=index%s.length,letter=s.guesses[row]?.[column]?.toUpperCase()??'',mark=marks[row]?.[column]??'empty';
        return {index,letter,mark,active:s.stage==='playing'&&row===s.guesses.length,label:`Row ${row+1}, letter ${column+1}: ${letter?letter+', ':''}${descriptions[mark]}`};
      }),
      keyboard:['ABCDEFGHIJKLM','NOPQRSTUVWXYZ'].map(row=>[...row].map(letter=>{
        const mark=keys[letter.toLowerCase()]??'unused';return {letter,mark,label:`${letter}: ${descriptions[mark]}`};
      }))});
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
      if(c.options.step!=='select'||c.options.mode!=='solo'||!isWordLength(c.options.length))return;
      let name:string;try{name=await c.client.member.getName(c.userId);}catch{name=`Player ${c.userId.slice(0,6)}`;}
      s={kind:this.id,id:game,community:c.client.communityId,channel:c.channelId,privatePost:c.source.post_id,publicPost:null,mode:'solo',
        x:{id:c.userId,name:[...name].slice(0,24).join('')},o:null,length:c.options.length,answer:chooseAnswer(c.options.length),guesses:[],stage:'playing',version:0};
    }else{
      if(c.options.version!==s.version){await c.update(await this.render(s));return;}
      if(c.options.step==='new'){s.answer=chooseAnswer(s.length,s.answer);s.guesses=[];s.stage='playing';}
      else if(c.options.step==='move'&&s.stage==='playing'){
        const parsed=parseGuess(c.options.guess,s.length);
        if('error' in parsed){await c.update(await this.render(s,parsed.error));return;}
        s.guesses.push(parsed.word);
        if(parsed.word===s.answer)s.stage='won';else if(s.guesses.length===maxGuesses)s.stage='lost';
      }else{await c.update(await this.render(s));return;}
      s.version++;
    }
    const html=await this.render(s);s.last={id:c.id,html};await writeJson(this.file(s.community,s.id),s);await c.update(html);
  }
}
