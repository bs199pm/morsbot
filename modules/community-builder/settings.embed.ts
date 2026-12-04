import {ButtonEmbed} from '../shared/button/button.embed.js';
import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {type Metric, type Section} from './sync.js';
import {communityPresentation} from './settings.presentation.js';
@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './settings.embed.css', imports: [ButtonEmbed]})
export class CommunityEmbed {
  rows: {section: Section; title: string; metric: Metric; note?: string}[] = [];
  valid = true;
  notice = '';
  reset: {token: string; keeper: string; channels: string[]; categories: string[]; channelNames: string; categoryNames: string} | null = null;
  action = {id: 'community.sync', required_permissions: '549755813888'};
  presentation = communityPresentation([]);
}
