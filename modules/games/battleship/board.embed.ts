import type {Presentation} from '../replay.js';
import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';
@EmbedComponent({baseUrl:import.meta.url,templateUrl:'./board.embed.html',styleUrl:'./board.embed.css'})
export class GameBoardEmbed {
  game='';version=0;phase='setup';stage='setup';heading='';hint='';notice='';
  privateBoard=false;setup=false;ready=false;vertical=false;canReady=false;canRemove=false;bot=false;own=false;
  action={id:'games.battleship',required_permissions:'0'};
  replay='';
  attackerId='';targetId='';winnerId='';replayMemberId='';replayText='';
  recentShots:{memberId:string;text:string}[]=[];
  replayCaption='';replayCells:{index:number;row:string;state:string}[]=[];
  presentation:Presentation=boardPresentation('w',false);
  players:{id:string;name:string;side:string;active:boolean;note:string}[]=[];
  columns=['','1','2','3','4','5','6','7','8','9','10'];
  ships:{index:number;name:string;length:string;selected:boolean;placed:boolean;label:string}[]=[];
  cells:{index:number;row:string;state:string;label:string;disabled:boolean;attributes:Record<string,string|undefined>}[]=[];
}
