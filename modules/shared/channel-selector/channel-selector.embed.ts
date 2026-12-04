import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ChannelOptionsEmbed} from './channel-options.embed.js';
import {channelResultLimit} from './channel-picker.script.js';

@EmbedComponent({selector: 'channel-selector', baseUrl: import.meta.url,
  templateUrl: './channel-selector.embed.html', styleUrl: './channel-selector.embed.css', imports: [ChannelOptionsEmbed]})
export class ChannelSelectorEmbed {
  prefix = '';
  anchorToTrigger = false;
  inFlow = false;
  searchLabel = 'Find a channel';
  label = 'Channel';
  channelId: string | null = null;
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  channelLabel = 'Choose a channel';
  resultText = '';
  channelOptions = Array.from({length: channelResultLimit}, () => '');
}
