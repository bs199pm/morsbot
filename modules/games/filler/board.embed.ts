import type {Presentation} from '../replay.js';
import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';
@EmbedComponent({baseUrl:import.meta.url,templateUrl:'./board.embed.html',styleUrl:'./board.embed.css'})
export class GameBoardEmbed{
  game='';winnerId='';version=0;stage='playing';hint='';
  action={id:'games.filler',required_permissions:'0'};
  replay='';
  presentation:Presentation=boardPresentation([]);
  players:{id:string;name:string;side:number;active:boolean;note:string;score:string}[]=[];
  cells:{index:number;color:number;owner:string;capture:string;label:string;recent:string}[]=[];
  previous:{color:number;owner:string}[]=[];
  colors:{index:number;name:string;label:string;disabled:boolean}[]=[];
}
