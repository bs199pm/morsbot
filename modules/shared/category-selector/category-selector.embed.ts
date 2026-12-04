import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {CategoryOptionsEmbed} from './category-options.embed.js';
import {categoryResultLimit} from './category-picker.script.js';

@EmbedComponent({selector: 'category-selector', baseUrl: import.meta.url,
  templateUrl: './category-selector.embed.html', styleUrl: '../channel-selector/channel-selector.embed.css', imports: [CategoryOptionsEmbed]})
export class CategorySelectorEmbed {
  label = 'Category';
  categoryId: string | null = null;
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  categoryLabel = 'Choose a category';
  resultText = '';
  categoryOptions = Array.from({length: categoryResultLimit}, () => '');
}
