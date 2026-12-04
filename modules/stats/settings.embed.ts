import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {ChannelSelectorEmbed} from '../shared/channel-selector/channel-selector.embed.js';
import {CategorySelectorEmbed} from '../shared/category-selector/category-selector.embed.js';
import {channelSelectorPresentation} from '../shared/channel-selector/presentation.js';
import {categorySelectorPresentation} from '../shared/category-selector/presentation.js';
import {channelPickerScript} from '../shared/channel-selector/channel-picker.script.js';
import {categoryPickerScript} from '../shared/category-selector/category-picker.script.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

export function statsSettingsScript(channels: string[], categories: string[]) {
  const channel = channelPickerScript(channels, '', 4), category = categoryPickerScript(categories, 4);
  return {version: 1 as const, events: {...channel.events, ...category.events},
    source: `event => {const channel = (${channel.source}); const category = (${category.source}); return event.id === null ? {patches: [...channel(event).patches, ...category(event).patches]} : event.id.startsWith('category-') ? category(event) : channel(event);}`};
}

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './stats.embed.css', imports: [ButtonEmbed, ChannelSelectorEmbed, CategorySelectorEmbed, ToggleEmbed]})
export class StatsSettingsEmbed {
  action = {id: 'stats.manage', required_permissions: '549755813888'};
  enabled = false;
  categoryId = '';
  categoryDirectoryVersion = 'none';
  categoryChoice = '-1';
  categoryLabel = 'Choose a category';
  categoryOptions = Array.from({length: 4}, () => '');
  channelId = '';
  directoryVersion = 'none';
  choice = '-1';
  channelLabel = 'Choose a channel';
  channelOptions = Array.from({length: 4}, () => '');
  script = statsSettingsScript([], []);
  revision = '0';
  notice = '';
  presentation = {keyframes: buttonKeyframes, rules: [...buttonPresentation, ...channelSelectorPresentation, ...categorySelectorPresentation, ...togglePresentation]};
}
