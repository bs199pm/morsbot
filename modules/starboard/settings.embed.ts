import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ChannelSelectorEmbed} from '../shared/channel-selector/channel-selector.embed.js';
import {channelPickerScript} from '../shared/channel-selector/channel-picker.script.js';
import {channelSelectorPresentation} from '../shared/channel-selector/presentation.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './settings.embed.css', imports: [ButtonEmbed, ChannelSelectorEmbed, ToggleEmbed]})
export class StarboardSettingsEmbed {
  action = {id: 'starboard.manage', required_permissions: '549755813888'};
  enabled = false;
  emojis = '⭐';
  threshold = 3;
  multiple = false;
  removeBelow = true;
  channelId = '';
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  channelLabel = 'Choose a channel';
  script = channelPickerScript([]);
  presentation = {keyframes: buttonKeyframes, rules: [
    ...channelSelectorPresentation,
    ...togglePresentation,
    ...buttonPresentation,
    {selector: 'button:focus-visible, input:focus-visible', styles: {outline: 'none', 'border-color': '#9040ef', 'box-shadow': '0 0 0 3px #9040ef80'}},
    {selector: '#notice:empty', styles: {display: 'none'}},
  ]};
  revision = '';
  notice = '';
}
