import {channelPickerScript} from '../shared/channel-selector/channel-picker.script.js';
import {categoryPickerScript} from '../shared/category-selector/category-picker.script.js';

export const trialsPickerLimit = 4;
export function trialsSettingsScript(channels: string[], categories: string[]) {
  const channel = channelPickerScript(channels, '', trialsPickerLimit), category = categoryPickerScript(categories, trialsPickerLimit);
  // Limit visible results to keep both pickers and active cases within the private reply size limit.
  return {version: 1 as const, events: {...channel.events, ...category.events},
    source: `event => {const channel = (${channel.source}); const category = (${category.source}); return event.id === null ? {patches: [...channel(event).patches, ...category(event).patches]} : event.id.startsWith('category-') ? category(event) : channel(event);}`};
}
