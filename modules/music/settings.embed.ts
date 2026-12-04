import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ChannelSelectorEmbed} from '../shared/channel-selector/channel-selector.embed.js';
import {channelPickerScript} from '../shared/channel-selector/channel-picker.script.js';
import {channelSelectorPresentation} from '../shared/channel-selector/presentation.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './settings.embed.css', imports: [ChannelSelectorEmbed, ToggleEmbed, ButtonEmbed]})
export class MusicSettingsEmbed {
  action = {id: 'music.manage', required_permissions: '549755813888'};
  enabled = false;
  channelId = '';
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  channelLabel = 'Choose a channel';
  script = channelPickerScript([]);
  revision = '';
  notice = '';
  presentation = {keyframes: buttonKeyframes, rules: [...channelSelectorPresentation, ...togglePresentation, ...buttonPresentation]};
}
