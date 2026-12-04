import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './notice.embed.html', styleUrl: './notice.embed.css'})
export class MemberNoticeEmbed {
  description = '';
  memberId = '';
  communityName = '';
  memberOrdinal = '';
  duration = '';
  initials = '?';
  leaving = false;
  presentation = {
    keyframes: {},
    rules: [
      {selector: '#member-notice', styles: {'border-radius': '22px'}},
      {selector: '#notice-content', styles: {padding: '0px 28px 26px'}},
      {selector: '#notice-cover', styles: {height: '144px'}},
      {selector: 'h2', styles: {'font-size': '28px', 'line-height': '34px'}},
      {selector: '#notice-brand', styles: {left: '28px', top: '22px'}},
      {selector: '#notice-closing', styles: {'margin-top': '24px'}},
      {selector: '#member-notice', max_width: 360, styles: {'border-radius': '18px'}},
      {selector: '#notice-content', max_width: 360, styles: {padding: '0px 20px 22px'}},
      {selector: '#notice-cover', max_width: 360, styles: {height: '116px'}},
      {selector: 'h2', max_width: 360, styles: {'font-size': '24px', 'line-height': '30px'}},
      {selector: '#notice-brand', max_width: 360, styles: {left: '20px', top: '18px'}},
      {selector: '#notice-closing', max_width: 360, styles: {'margin-top': '16px'}},
    ],
  };
}
