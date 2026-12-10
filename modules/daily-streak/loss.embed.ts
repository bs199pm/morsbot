import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './loss.embed.html', styleUrl: '../stats/stats.embed.css'})
export class DailyStreakLossEmbed {
  memberId = '';
  days = 7;
  date = '';
}
