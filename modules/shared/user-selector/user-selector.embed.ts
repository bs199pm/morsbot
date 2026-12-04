import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {UserOptionsEmbed} from './user-options.embed.js';
import {userResultLimit} from './user-picker.script.js';

@EmbedComponent({selector: 'user-selector', baseUrl: import.meta.url,
  templateUrl: './user-selector.embed.html', styleUrl: './user-selector.embed.css', imports: [UserOptionsEmbed]})
export class UserSelectorEmbed {
  label = 'User';
  userId: string | null = null;
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  userLabel = 'Choose a user';
  resultText = '';
  userOptions = Array.from({length: userResultLimit}, () => '');
}
