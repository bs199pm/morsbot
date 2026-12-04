import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {permissionMask} from '@pulchra/standard-library/commands';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {ChannelSelectorEmbed} from '../shared/channel-selector/channel-selector.embed.js';
import {CategorySelectorEmbed} from '../shared/category-selector/category-selector.embed.js';
import {categorySelectorPresentation} from '../shared/category-selector/presentation.js';
import {trialsSettingsScript, trialsPickerLimit} from './settings.script.js';
import {channelSelectorPresentation} from '../shared/channel-selector/presentation.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './trials.embed.css', imports: [ButtonEmbed, ChannelSelectorEmbed, CategorySelectorEmbed, ToggleEmbed]})
export class TrialSettingsEmbed {
  action = {id: 'trial.manage', required_permissions: permissionMask(['administrator'])};
  enabled = false;
  categoryId = '';
  categoryDirectoryVersion = 'none';
  categoryChoice = '-1';
  categoryLabel = 'Choose a category';
  categoryOptions = Array.from({length: trialsPickerLimit}, () => '');
  channelId = '';
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  channelLabel = 'Choose a channel';
  script = trialsSettingsScript([], []);
  channelOptions = Array.from({length: trialsPickerLimit}, () => '');
  revision = '0';
  verdictMinutes = 1440;
  punishmentMinutes = 720;
  notice = '';
  page = 0;
  hasPrevious = false;
  hasNext = false;
  cases: {id: string; number: number; accused: string; stage: string; label: string}[] = [];
  presentation = {keyframes: buttonKeyframes, rules: [...buttonPresentation, ...togglePresentation, ...channelSelectorPresentation, ...categorySelectorPresentation]};
}
