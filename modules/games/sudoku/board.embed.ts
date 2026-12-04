import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';
@EmbedComponent({baseUrl:import.meta.url,templateUrl:'./board.embed.html',styleUrl:'./board.embed.css'})
export class GameBoardEmbed {
  game='';version=0;player={id:'',name:''};selected=-1;done=false;hint='';progress='';
  action={id:'games.sudoku',required_permissions:'0'};
  presentation=boardPresentation(-1,false);
  cells:{index:number;label:string;attributes:Record<string,string>}[]=[];
  keys=Array.from({length:10},(_,i)=>({value:i===9?0:i+1,label:i===9?'Erase':String(i+1),symbol:i===9?'\u00d7':String(i+1)}));
}
