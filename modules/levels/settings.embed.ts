import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {ChannelSelectorEmbed} from '../shared/channel-selector/channel-selector.embed.js';
import {levelsSettingsScript} from './settings.script.js';
import {LevelsExcludedEmbed} from './excluded.embed.js';
import {channelSelectorPresentation} from '../shared/channel-selector/presentation.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './levels.embed.css', imports: [ButtonEmbed, ChannelSelectorEmbed, ToggleEmbed, LevelsExcludedEmbed]})
export class LevelsSettingsEmbed {
  action = {id: 'levels.manage', required_permissions: '549755813888'};
  enabled = false;
  doubling = 7;
  messageXp = 10;
  reactionXp = 2;
  voiceXp = 5;
  excluded = '[]';
  excludedRows: {id: string; name: string}[] = [];
  excludedPages = 1;
  excludedPage = 0;
  excludeChoice = '-1';
  excludeLabel = 'Choose a channel';
  excludeQuery = '';
  excludeVersion = 'none';
  channelOptions = Array.from({length: 12}, () => '');
  channelId = '';
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  channelLabel = 'Choose a channel';
  script = levelsSettingsScript([]);
  revision = '0';
  notice = '';
  curve = 'Level 2: 83 · Level 10: 1,154 · Level 50: 101,333 · Level 99: 13,034,431';
  presentation = {keyframes: buttonKeyframes, rules: [...channelSelectorPresentation, ...togglePresentation, ...buttonPresentation,
    ...channelSelectorPresentation.map(rule => ({...rule, selector: rule.selector.replace(/#([a-z-]+)/g, '#exclude_$1')})),
    {selector: '#exclude-add', styles: {'margin-top': '26px', 'min-height': '32px', padding: '4px 12px'}},
    {selector: '#curve-tooltip', styles: {display: 'none'}},
    {selector: '#curve-row:has(#curve-info:hover) #curve-tooltip, #curve-row:has(#curve-info:focus) #curve-tooltip', styles: {display: 'block'}},
    {selector: '#notice:empty', styles: {display: 'none'}}]};
}
