import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({selector: 'embed-toggle', baseUrl: import.meta.url,
  templateUrl: './toggle.embed.html', styleUrl: './toggle.embed.css'})
export class ToggleEmbed {
  id = '';
  name = '';
  label = '';
  checked = false;
  disabled = false;
  action: {id: string; required_permissions: string} | null = null;
  actionArgs: Record<string, string | number | boolean> = {};
}
