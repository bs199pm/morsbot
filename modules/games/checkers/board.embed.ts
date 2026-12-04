import type {Presentation} from '../replay.js';
import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';
@EmbedComponent({baseUrl:import.meta.url,templateUrl:'./board.embed.html',styleUrl:'./board.embed.css'})
export class GameBoardEmbed {
  title='Checkers'; game='';winnerId='';version=0;stage='playing';hint='';
  action={id:'games.checkers',required_permissions:'0'};
  replay='';
  presentation:Presentation=boardPresentation([]);
  players:{id:string;name:string;side:string;active:boolean;note:string}[]=[];
  cells:{index:number;piece:string;symbol:string;owner:string;dark:boolean;selected:boolean;target:boolean;disabled:boolean;label:string}[]=[];
}
