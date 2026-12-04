import type {Presentation} from '../replay.js';
import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {boardPresentation} from './board.presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './board.embed.html', styleUrl: './board.embed.css'})
export class GameBoardEmbed {
  title = 'Connect 4';
  presentation:Presentation = boardPresentation;
  replay='';
  players: {id:string;mark:string;name:string;initials:string;active:boolean;note:string}[] = [];
  game = '';
  version = 0;
  stage = 'setup';
  status = '';
  action = {id:'games.connect_four',required_permissions:'0'};
  columns: {index:number; disabled:boolean; label:string; description:string;
    cells:{index:number; mark:string; label:string; winning:boolean; preview:string}[]}[] = [];
}
