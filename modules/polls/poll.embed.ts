import {ButtonEmbed} from '../shared/button/button.embed.js';
import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {pollPresentation} from './poll.presentation.js';
import {pollSetupScript} from './setup.script.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';

@EmbedComponent({baseUrl:import.meta.url, templateUrl:'./poll.embed.html', styleUrl:'./poll.embed.css', imports: [ButtonEmbed, ToggleEmbed]})
export class PollEmbed {
  presentation = pollPresentation;
  setupScript = pollSetupScript;
  setupRows = Array.from({length:10}, (_, index) => index);
  setupLabels = Array.from({length:10}, (_, index) => index + 1);
  poll = '';
  owner = '';
  stage = 'setup';
  question = '';
  items = '[]';
  item = '';
  rows: {index:number; label:string; count:number; percent:number; rank:number}[] = [];
  duration = 1;
  unit = 'hours';
  live = false;
  allowChanges = false;
  showResults = false;
  endsAt = '';
  notice = '';
  setupAction = {id:'poll.setup', required_permissions:'0'};
  voteAction = {id:'poll.vote', required_permissions:'0'};
  unitOptions = [{value:'minutes', label:'Minutes'}, {value:'hours', label:'Hours'}, {value:'days', label:'Days'}];
}
