import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({selector: 'category-options', baseUrl: import.meta.url,
  templateUrl: './category-options.embed.html', styleUrl: '../channel-selector/channel-options.embed.css'})
export class CategoryOptionsEmbed {options: string[] = [];}
