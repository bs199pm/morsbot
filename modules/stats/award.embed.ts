import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './award.embed.html', styleUrl: './stats.embed.css'})
export class TopYapperEmbed {
  memberId = '';
  date = '';
  messages = '0';
  xp = '0';
  preview = false;
}
