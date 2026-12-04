import {EmbedComponent} from '@pulchra/standard-library/embeds';
import {ButtonEmbed} from '../shared/button/button.embed.js';
import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {ChannelSelectorEmbed} from '../shared/channel-selector/channel-selector.embed.js';
import {channelPickerScript} from '../shared/channel-selector/channel-picker.script.js';
import {channelSelectorPresentation} from '../shared/channel-selector/presentation.js';
import {ToggleEmbed} from '../shared/toggle/toggle.embed.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

@EmbedComponent({baseUrl: import.meta.url, templateUrl: './settings.embed.html', styleUrl: './roles.embed.css', imports: [ButtonEmbed, ChannelSelectorEmbed, ToggleEmbed]})
export class RolesSettingsEmbed {
  action = {id: 'roles.manage', required_permissions: '549755813888'};
  enabled = true;
  canPublish = false;
  revision = '';
  group = '';
  title = '';
  description = '';
  type = 'any';
  groups: {value: string; label: string}[] = [{value: 'none', label: 'No groups yet'}];
  types = [{value: 'any', label: 'Any — toggle multiple roles'}, {value: 'unique', label: 'Unique — choose one, change later'}, {value: 'permanent', label: 'Permanent — choose one once'}];
  rows: {index: number; role: string; description: string}[] = [];
  channelId = '';
  directoryVersion = 'none';
  choice = '-1';
  query = '';
  channelLabel = 'Choose a channel';
  script: ReturnType<typeof channelPickerScript> | undefined = channelPickerScript([]);
  notice = '';
  presentation = {keyframes: buttonKeyframes, rules: [...buttonPresentation, ...channelSelectorPresentation,
    {selector: '[data-role-entry="true"]', styles: {display: 'grid', gap: '6px', padding: '10px', border: '1px solid #bf9ef147', 'border-radius': '10px'}},
    {selector: 'input, select', styles: {width: '100%', 'min-width': '0px', padding: '6px 10px', border: '1px solid #bf9ef147', 'border-radius': '8px', 'background-color': '#241a32', color: '#f6f3fc', 'font-size': '14px'}},
    {selector: '#group-choice', styles: {height: '36px'}},
    {selector: '#group-row label', styles: {'margin-bottom': '0px'}},
    {selector: '[data-role-entry="true"] label', styles: {'margin-bottom': '0px'}},
    {selector: '[data-icon-button="true"]', styles: {position: 'relative', width: '32px', height: '32px', 'min-height': '32px', 'flex-shrink': '0', padding: '0px', 'border-radius': '8px', 'border-width': '1px', 'border-style': 'solid', 'font-size': '0px', cursor: 'pointer'}},
    {selector: '[data-icon-button="true"]:not(:disabled)::before, [data-icon-button="true"]:not(:disabled)::after', styles: {content: '""', position: 'absolute', 'box-sizing': 'border-box', 'pointer-events': 'none'}},
    {selector: '[data-icon="back"]:not(:disabled)::before', styles: {left: '8px', top: '10px', width: '10px', height: '10px', 'border-left': '2px solid currentColor', 'border-bottom': '2px solid currentColor', transform: 'rotate(45deg)'}},
    {selector: '[data-icon="back"]:not(:disabled)::after', styles: {left: '8px', top: '14px', width: '14px', height: '2px', 'background-color': 'currentColor', 'border-radius': '1px'}},
    {selector: '[data-icon="trash"]:not(:disabled)::before', styles: {left: '9px', top: '11px', width: '12px', height: '13px', border: '2px solid currentColor', 'border-top': '0px solid transparent', 'border-radius': '0px 0px 3px 3px'}},
    {selector: '[data-icon="trash"]:not(:disabled)::after', styles: {left: '7px', top: '7px', width: '16px', height: '4px', 'border-bottom': '2px solid currentColor', 'background-image': 'linear-gradient(90deg, transparent 31.25%, currentColor 31.25%, currentColor 68.75%, transparent 68.75%)'}},
    {selector: '[data-icon-button="true"]:disabled::before', styles: {position: 'absolute', left: 'calc(50% - 6px)', top: 'calc(50% - 6px)', 'margin-right': '0px'}},
    {selector: '#notice:empty', styles: {display: 'none'}},
    {selector: 'input:focus-visible, select:focus-visible', styles: {outline: '2px solid #9040ef'}}]};
  homePresentation = {keyframes: buttonKeyframes, rules: [
    ...this.presentation.rules.filter(rule => !rule.selector.includes('[data-icon')),
    ...togglePresentation,
  ]};
}
