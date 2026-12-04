import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';
import type {Direction} from './rules.js';
@EmbedComponent({baseUrl:import.meta.url,templateUrl:'./board.embed.html',styleUrl:'./board.embed.css'})
export class GameBoardEmbed {
  game='';version=0;player={id:'',name:''};score=0;hint='';won=false;
  action={id:'games.twenty_forty_eight',required_permissions:'0'};
  presentation=boardPresentation([]);
  cells:{index:number;value:string;label:string}[]=[];
  controls:{direction:Direction;symbol:string;label:string;disabled:boolean}[]=[];
}
