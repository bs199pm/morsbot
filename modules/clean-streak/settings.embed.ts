import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {ChannelSelectorEmbed} from '../shared/channel-selector/channel-selector.embed.js';
import {channelPickerScript} from '../shared/channel-selector/channel-picker.script.js';
import {channelSelectorPresentation} from '../shared/channel-selector/presentation.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './streak.embed.css', imports: [ButtonEmbed, ChannelSelectorEmbed, ToggleEmbed]})
export class CleanStreakSettingsEmbed {
  action = {id: 'clean_streaks.settings', required_permissions: '549755813888'};
  enabled = false;
  announceLosses = false;
  announceMilestones = true;
  milestoneDays = 7;
  channelId = '';
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  channelLabel = 'Choose a channel';
  script = channelPickerScript([]);
  revision = '0';
  notice = '';
  presentation = {keyframes: buttonKeyframes, rules: [...channelSelectorPresentation, ...togglePresentation, ...buttonPresentation,
    {selector: '#channel-popup', styles: {position: 'static', height: '180px', 'margin-top': '6px'}},
    {selector: '#notice:empty', styles: {display: 'none'}}]};
}
