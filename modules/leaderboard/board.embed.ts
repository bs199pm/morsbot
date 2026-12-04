import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {DropdownEmbed} from '../shared/dropdown/dropdown.embed.js';
import {dropdown, dropdownScript, dropdownPresentation} from '../shared/dropdown/dropdown.js';

export function leaderboardDropdown(value = 'levels') {
  return dropdown({id: 'leaderboard-category', name: 'category', label: 'Leaderboard', value, showLabel: false,
    action: {id: 'leaderboard.view', required_permissions: '0'},
    options: [{value: 'levels', label: 'Levels'}, {value: 'daily_streaks', label: 'Daily Streaks'}, {value: 'starboard', label: 'Starboard'}, {value: 'top_yappers', label: 'Top Yappers'}]});
}

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './board.embed.html', styleUrl: './board.embed.css', imports: [ButtonEmbed, DropdownEmbed]})
export class LeaderboardEmbed {
  action = {id: 'leaderboard.view', required_permissions: '0'};
  category = 'levels';
  categoryDropdown = leaderboardDropdown();
  script = dropdownScript(this.categoryDropdown);
  days = 7;
  page = 1;
  pages = 1;
  total = 0;
  comparison = '';
  notice = '';
  presentation = {keyframes: buttonKeyframes, rules: [...buttonPresentation, ...dropdownPresentation(this.categoryDropdown),
    {selector: '#periods [data-variant="primary"]', styles: {'background-color': '#bf9ef133', 'border-color': '#bf9ef188', color: '#e5d5fb'}},
    {selector: '#periods [data-variant="primary"]:hover:not(:disabled)', styles: {'background-color': '#bf9ef147'}},
  ]};
  periods = [7, 30];
  slots = Array.from({length: 10}, (_, i) => i);
  rows: {id: string; rank: number; change: string; value: string; tone: string}[] = [];
}
