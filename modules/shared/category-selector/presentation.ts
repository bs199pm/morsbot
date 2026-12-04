import {channelSelectorPresentation} from '../channel-selector/presentation.js';

// Both pickers share their CSS and presentation rules, including hover and chevron.
export const categorySelectorPresentation = channelSelectorPresentation.map(rule => ({...rule,
  selector: rule.selector.replaceAll('#channel-', '#category-')}));
