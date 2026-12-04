import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {permissionMask} from '@pulchra/standard-library/commands';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './case.embed.html', styleUrl: './trials.embed.css', imports: [ButtonEmbed]})
export class TrialCaseEmbed {
  trial = '';
  number = 0;
  accuser = '';
  accused = '';
  description = '';
  stage = 'review';
  label = 'Awaiting review';
  endsAt = '';
  outcome = '';
  notice = '';
  total = 0;
  choices: {value: string; label: string; count: number}[] = [];
  reviewAction = {id: 'trial.review', required_permissions: permissionMask(['administrator'])};
  voteAction = {id: 'trial.vote', required_permissions: '0'};
  presentation = {keyframes: buttonKeyframes, rules: buttonPresentation};
}
