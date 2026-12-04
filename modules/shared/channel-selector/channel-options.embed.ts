import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({baseUrl: import.meta.url, selector: 'channel-options',
  templateUrl: './channel-options.embed.html', styleUrl: './channel-options.embed.css'})
export class ChannelOptionsEmbed {
  prefix = '';
  options: string[] = [];
}
