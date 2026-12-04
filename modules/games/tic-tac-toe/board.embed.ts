import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';
import type {Presentation} from '../replay.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './board.embed.html', styleUrl: './board.embed.css'})
export class GameBoardEmbed {
  title = 'Tic-tac-toe';
  presentation:Presentation = boardPresentation;
  replay='';
  players: {id:string;mark:string;name:string;initials:string;active:boolean;note:string}[] = [];
  game = '';
  version = 0;
  stage = 'setup';
  status = '';
  turn = 'X';
  pendingStatus = '';
  action = {id:'games.tic_tac_toe',required_permissions:'0'};
  cells: {index:number; mark:string; winning:boolean; label:string; disabled:boolean}[] = [];
}
