import {EmbedComponent} from '@pulchra/standard-library/embeds';
import type {GameChoice} from './registration.js';
import {pickerPresentation} from './picker.presentation.js';

@EmbedComponent({
  baseUrl: import.meta.url,
  templateUrl: './picker.embed.html',
  styleUrl: './picker.embed.css',
})
export class GamePickerEmbed {
  games:GameChoice[] = [];
  presentation = pickerPresentation([]);
}
