import {EmbedComponent} from '@pulchra/standard-library/embeds';

export const levelsProgressPresentation = (percent: number) => ({keyframes: {}, rules: [
  {selector: '#xp-fill', styles: {width: `${percent}%`}},
  {selector: '#level-hero', styles: {gap: '18px'}},
  {selector: '#level-portrait', styles: {width: '84px', height: '84px'}},
  {selector: '#level-title', styles: {'font-size': '46px'}},
  {selector: '#level-hero', max_width: 360, styles: {gap: '12px'}},
  {selector: '#level-portrait', max_width: 360, styles: {width: '64px', height: '64px'}},
  {selector: '#level-title', max_width: 360, styles: {'font-size': '34px'}},
]});

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './progress.embed.html', styleUrl: './progress.embed.css'})
export class LevelsProgressEmbed {
  memberId = '';
  level = 1;
  total = '0';
  rankLabel = '';
  remaining = '83';
  percent = 0;
  maximum = false;
  announcement = false;
  enabled = true;
  presentation = levelsProgressPresentation(0);
}
