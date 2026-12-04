import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './settings.embed.css', imports: [ToggleEmbed]})
export class MorsReplySettingsEmbed {
  presentation = {keyframes: {}, rules: togglePresentation};
  action = {id: 'morsreply.manage', required_permissions: '549755813888'};
  enabled = false;
  model = '';
  revision = '';
  notice = '';
}
