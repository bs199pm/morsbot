import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {RoleSelectorEmbed} from './role-selector/role-selector.embed.js';
import {UserSelectorEmbed} from './user-selector/user-selector.embed.js';

// A complete host card for the preview gallery and selector acceptance tests.
export class SelectorPreviewEmbed {
  kind = 'role';
  selectedId = null;
  directoryVersion = 'none';
  choice = '-1';
  roleLabel = 'Choose a role';
  userLabel = 'Choose a user';
  script = undefined;
  presentation = {keyframes: {}, rules: []};
}
EmbedComponent({baseUrl: import.meta.url, templateUrl: './selector-preview.embed.html', styleUrl: './selector-preview.embed.css',
  imports: [RoleSelectorEmbed, UserSelectorEmbed]})(SelectorPreviewEmbed);
