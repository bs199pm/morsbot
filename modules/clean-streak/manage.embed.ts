import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './manage.embed.html', styleUrl: './streak.embed.css', imports: [ButtonEmbed, ToggleEmbed]})
export class CleanStreakManageEmbed {
  action = {id: 'clean_streak.manage', required_permissions: '0'};
  owner = '';
  enabled = false;
  revision = '0';
  notice = '';
  view = 'list';
  selectedId = '';
  selectedName = '';
  total = 0;
  page = 0;
  pages = 1;
  streaks: {id: string; index: number; name: string; duration: string; since: string; public: boolean}[] = [];
  presentation = {keyframes: buttonKeyframes, rules: [...togglePresentation, ...buttonPresentation,
    {selector: '#notice:empty', styles: {display: 'none'}}]};
}
