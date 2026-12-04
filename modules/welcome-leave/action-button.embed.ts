import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({selector: 'action-button', baseUrl: import.meta.url, templateUrl: './action-button.embed.html'})
export class ActionButtonEmbed {
  command = '';
  args: Record<string, string | boolean | number> = {};
  label = '';
}
