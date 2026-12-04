import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
import {channelSelectorPresentation} from '../shared/channel-selector/presentation.js';
import {togglePresentation} from '../shared/toggle/presentation.js';

// Scoped state styles use Pulchra's presentation API, so they can override base
// colors without inline-style specificity. Values follow Pulchra's Spartan theme.
export const settingsPresentation = {
  keyframes: buttonKeyframes,
  rules: [
    {selector:'button, input, summary',styles:{
      'transition':'background-color 150ms ease, border-color 150ms ease, box-shadow 150ms ease, transform 150ms ease',
      'background-clip':'padding-box',
    }},
    ...channelSelectorPresentation,
    ...togglePresentation,
    ...buttonPresentation,
    {selector:'button:focus-visible, input:focus-visible, summary:focus-visible',styles:{
      'outline':'none','border-color':'#9040ef','box-shadow':'0 0 0 3px #9040ef80',
    }},
    {selector:'button:active:not(:disabled)',styles:{'transform':'translateY(1px)'}},
    {selector:'button:disabled, input:disabled, select:disabled',styles:{'opacity':'0.5','cursor':'not-allowed','pointer-events':'none'}},
    {selector:'input::placeholder',styles:{'color':'#ada8b9'}},
    {selector:'#notice:empty, #preview-label:empty, #message-preview:empty',styles:{'display':'none'}},
  ],
};
