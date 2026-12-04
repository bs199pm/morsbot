import {ButtonEmbed} from '../shared/button/button.embed.js';
import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ChannelSelectorEmbed} from '../shared/channel-selector/channel-selector.embed.js';
import {settingsPresentation} from './settings.presentation.js';
import {channelPickerScript} from '../shared/channel-selector/channel-picker.script.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';

// Keep the private settings reply within its 32 KiB signed-record budget.
export const welcomeChannelResultLimit = 12;

@EmbedComponent({
  baseUrl: import.meta.url,
  templateUrl: './settings.embed.html',
  styleUrl: './settings.embed.css',
  imports: [ButtonEmbed, ChannelSelectorEmbed, ToggleEmbed],
})
export class WelcomeSettingsEmbed {
  presentation = settingsPresentation;
  notice = '';
  saveAction = {id: 'welcome_leave.save', required_permissions: '549755813888'};
  previewAction = {id: 'welcome_leave.preview', required_permissions: '549755813888'};
  welcomeEnabled = false;
  leaveEnabled = false;
  channelId: string | null = null;
  directoryVersion = 'none';
  query = '';
  choice = '-1';
  script = channelPickerScript([], '', welcomeChannelResultLimit);
  channelOptions = Array.from({length: welcomeChannelResultLimit}, () => '');
  channelLabel = 'Choose a channel';
  resultText = '';
}
