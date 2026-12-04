import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {ChannelSelectorEmbed} from '../shared/channel-selector/channel-selector.embed.js';
import {channelPickerScript} from '../shared/channel-selector/channel-picker.script.js';
import {channelSelectorPresentation} from '../shared/channel-selector/presentation.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './settings.embed.css', imports: [ButtonEmbed, ChannelSelectorEmbed, ToggleEmbed]})
export class DailyStreakSettingsEmbed {
  action = {id: 'daily_streak.manage', required_permissions: '549755813888'};
  enabled = false;
  recordOnly = true;
  lossThreshold = 3;
  channelId = '';
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  channelLabel = 'Choose a channel';
  script = channelPickerScript([]);
  revision = '0';
  notice = '';
  pausedMembers: {id: string; streak: string}[] = [];
  presentation = {keyframes: buttonKeyframes, rules: [...channelSelectorPresentation, ...togglePresentation, ...buttonPresentation,
    {selector: '#channel-popup', styles: {position: 'static', height: '180px', 'margin-top': '6px'}},
    {selector: '#loss-threshold-row', styles: {display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '10px', 'flex-wrap': 'wrap'}},
    {selector: '#daily-streak-settings:has(#record-only:checked) #loss-threshold-row', styles: {display: 'none'}},
    {selector: '#notice:empty', styles: {display: 'none'}}]};
}
