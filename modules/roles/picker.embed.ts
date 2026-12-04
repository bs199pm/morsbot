import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './picker.embed.html', styleUrl: './roles.embed.css', imports: [ButtonEmbed]})
export class RolePickerEmbed {
  action = {id: 'roles.pick', required_permissions: '0'};
  group = '';
  version = '';
  title = '';
  description = '';
  hint = '';
  type = 'any';
  preview = false;
  rows: {index: number; role: string; description: string; roleId?: string}[] = [];
  presentation = {keyframes: buttonKeyframes, rules: [...buttonPresentation,
    {selector: '#role-choices button', styles: {width: '100%', 'text-align': 'left', 'white-space': 'normal', 'overflow-wrap': 'anywhere'}},
  ]};
}
