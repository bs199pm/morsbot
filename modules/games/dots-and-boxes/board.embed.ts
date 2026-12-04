import type {Presentation} from '../replay.js';
import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';

export type BoardCell = {key:number;kind:string;axis:string;edge:number;owner:string;label:string;initials:string;disabled:boolean;nextTurn:string};

@EmbedComponent({baseUrl:import.meta.url,templateUrl:'./board.embed.html',styleUrl:'./board.embed.css'})
export class GameBoardEmbed {
  title = 'Dots & Boxes';
  presentation:Presentation = boardPresentation;
  replay='';
  game = '';
  version = 0;
  stage = 'setup';
  turn = 'X';
  status = '';
  players:{id:string;mark:string;name:string;initials:string;active:boolean;note:string}[] = [];
  cells:BoardCell[] = [];
  action = {id:'games.dots_and_boxes',required_permissions:'0'};
}
