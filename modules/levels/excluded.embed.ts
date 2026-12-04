import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({selector: 'levels-excluded', baseUrl: import.meta.url, templateUrl: './excluded.embed.html', styleUrl: './levels.embed.css'})
export class LevelsExcludedEmbed {
  rows: {id: string; name: string}[] = [];
  page = 0;
  pages = 1;
  action = {id: 'levels.manage', required_permissions: '549755813888'};
}
