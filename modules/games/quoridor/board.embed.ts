import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';
@EmbedComponent({baseUrl:import.meta.url,templateUrl:'./board.embed.html',styleUrl:'./board.embed.css'})
export class GameBoardEmbed{
  game='';winnerId='';version=0;stage='playing';result='';tool='move';
  action={id:'games.quoridor',required_permissions:'0'};
  presentation=boardPresentation('move');
  players:{id:string;name:string;side:number;active:boolean;note:string}[]=[];
  cells:{index:number;className:string;label:string;symbol:string;target:boolean}[]=[];
  walls:{className:string;label:string}[]=[];
  slots:{index:number;legal:boolean;className:string;label:string}[]=[];
  tools:{id:string;label:string;disabled:boolean}[]=[];
}
