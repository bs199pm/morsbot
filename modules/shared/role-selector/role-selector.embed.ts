import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {RoleOptionsEmbed} from './role-options.embed.js';
import {roleResultLimit} from './role-picker.script.js';

@EmbedComponent({selector: 'role-selector', baseUrl: import.meta.url,
  templateUrl: './role-selector.embed.html', styleUrl: './role-selector.embed.css', imports: [RoleOptionsEmbed]})
export class RoleSelectorEmbed {
  label = 'Role';
  roleId: string | null = null;
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  roleLabel = 'Choose a role';
  resultText = '';
  roleOptions = Array.from({length: roleResultLimit}, () => '');
}
