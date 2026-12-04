import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({selector: 'starboard-post', baseUrl: import.meta.url, templateUrl: './post.embed.html', styleUrl: './post.embed.css'})
export class StarboardPostEmbed {
  memberId = '';
  initials = '?';
  body = '';
  channel = '';
  count = 3;
  contentWarning = '';
}
