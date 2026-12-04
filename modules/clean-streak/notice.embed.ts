import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './notice.embed.html', styleUrl: './streak.embed.css'})
export class CleanStreakNoticeEmbed {
  memberId = '';
  name = 'Example clean streak';
  duration = '7 days, 0 minutes';
  loss = false;
}
