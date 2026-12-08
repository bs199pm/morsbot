import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {RoleSelectorEmbed} from '../shared/role-selector/role-selector.embed.js';
import {roleSelectorPresentation} from '../shared/role-selector/presentation.js';
import {rolePickerScript} from '../shared/role-selector/role-picker.script.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './settings.embed.css',
  imports: [ButtonEmbed, RoleSelectorEmbed, ToggleEmbed]})
export class NewUserSettingsEmbed {
  action = {id: 'new_user.save', required_permissions: '549755813888'};
  enabled = false;
  roleId = '';
  days = 7;
  revision = '0';
  choice = '-1';
  directoryVersion = 'none';
  roleLabel = 'Choose a role';
  notice = '';
  script = rolePickerScript([]);
  presentation = {keyframes: buttonKeyframes, rules: [...buttonPresentation, ...togglePresentation, ...roleSelectorPresentation]};
}
