import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {dropdown} from './dropdown.js';

@EmbedComponent({selector: 'embed-dropdown', baseUrl: import.meta.url, templateUrl: './dropdown.embed.html', styleUrl: './dropdown.embed.css'})
export class DropdownEmbed {
  config = dropdown({id: 'dropdown', name: 'selection', label: 'Select', options: []});
}
