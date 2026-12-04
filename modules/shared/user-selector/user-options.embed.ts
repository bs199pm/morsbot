import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({baseUrl: import.meta.url, selector: 'user-options',
  templateUrl: './user-options.embed.html', styleUrl: './user-options.embed.css'})
export class UserOptionsEmbed {
  options: string[] = [];
}
