import {channelPickerScript} from '../shared/channel-selector/channel-picker.script.js';

export function levelsSettingsScript(names: string[]) {
  // Share the channel data and process one picker per event (32-patch limit).
  const picker = channelPickerScript(names, ['', 'exclude_'], 12);
  return {...picker, events: {...picker.events, 'curve-info': ['click' as const]},
    source: `event => event.id === 'curve-info' ? {patches: []} : (${picker.source})(event)`};
}
