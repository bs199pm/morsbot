import {EmbedComponent} from '@pulchra/standard-library/embeds';

type Action = {id: string; required_permissions: string};

@EmbedComponent({selector: 'embed-button', baseUrl: import.meta.url,
  templateUrl: './button.embed.html', styleUrl: './button.embed.css'})
export class ButtonEmbed {
  id = '';
  label = '';
  ariaLabel = '';
  variant: 'primary' | 'secondary' | 'danger' = 'secondary';
  size: 'default' | 'small' = 'default';
  disabled = false;
  action: Action | null = null;
  events: Record<string, Action> | null = null;
  actionArgs: Record<string, string | number | boolean> = {};
  visibleWhen?: {version: 1; condition: {op: 'member'; id: string}};
}
