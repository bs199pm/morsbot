import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';
@EmbedComponent({baseUrl:import.meta.url,templateUrl:'./board.embed.html',styleUrl:'./board.embed.css'})
export class GameBoardEmbed {
  game='';version=0;length=5;hint='';done=false;inputId='guess-0';
  action={id:'games.wordle',required_permissions:'0'};
  presentation=boardPresentation(5);
  cells:{index:number;letter:string;mark:string;label:string;active:boolean}[]=[];
  keyboard:{letter:string;mark:string;label:string}[][]=[];
}
