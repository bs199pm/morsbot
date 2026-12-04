import {buttonKeyframes, buttonPresentation} from '../shared/button/presentation.js';
// Keep interactive colors in scoped rules so hover and focus override them.
import {togglePresentation} from '../shared/toggle/presentation.js';
type Rule = {selector:string; styles:Record<string, string>};
export const pollPresentation: {keyframes: Record<string, {offset:number; styles:Record<string,string>}[]>; rules: Rule[]} = {
  keyframes: buttonKeyframes,
  rules: [
    {selector:'button, input, select', styles:{
      'transition':'background-color 150ms ease, border-color 150ms ease, box-shadow 150ms ease, transform 150ms ease',
      'background-clip':'padding-box',
    }},
    {selector:'button', styles:{'background-color':'#00000020', 'border-color':'#ffffff26', 'font-size':'13px'}},
    {selector:'button:hover', styles:{'background-color':'#ffffff08', 'border-color':'#ffffff66'}},
    {selector:'input, select', styles:{'background-color':'#bf9ef115', 'border-color':'#bf9ef147'}},
    {selector:'input:hover, select:hover', styles:{'background-color':'#bf9ef124'}},
    ...togglePresentation,
    ...buttonPresentation,
    {selector:'#unit', styles:{'color-scheme':'dark'}},
    {selector:'#unit option', styles:{'background-color':'#27242b', 'color':'#f6f3fc'}},
    {selector:'#unit option:checked', styles:{'background-color':'#46305f', 'color':'#f6f3fc'}},
    {selector:'button:focus-visible, input:focus-visible, select:focus-visible', styles:{
      'outline':'none', 'border-color':'#9040ef', 'box-shadow':'0 0 0 3px #9040ef80',
    }},
    {selector:'button:active:not(:disabled)', styles:{'transform':'translateY(1px)'}},
    {selector:'button:disabled, input:disabled, select:disabled', styles:{'opacity':'0.5', 'cursor':'not-allowed', 'pointer-events':'none'}},
    // Desktop disables the clicked action until its receipt settles, then
    // removes this feedback on success or failure. IDs survive compilation;
    // template classes are consumed when compiling the static styles.
    {selector:Array.from({length:10}, (_, index) => `#choice-${index}:disabled`).join(', '),
      styles:{'opacity':'1', 'background-color':'#9040ef55',
      'box-shadow':'inset 0 0 0 1px #bf9ef1'}},
    {selector:'input::placeholder', styles:{'color':'#ada8b9'}},
    {selector:'#notice:empty', styles:{'display':'none'}},
  ],
};

export function pollResultsPresentation(rows: {index:number; count:number; percent:number}[]) {
  return {...pollPresentation, rules:[...pollPresentation.rules, ...rows.flatMap((row): Rule[] => [
    {selector:`#choice-${row.index}, #result-${row.index}`, styles:{
      'background-image':`linear-gradient(90deg, #9040ef55 0%, #bf9ef155 ${row.percent}%, #ffffff00 ${row.percent}%, #ffffff00 100%)`,
    }},
    {selector:`#choice-${row.index}`, styles:{'padding-right':'40%'}},
    {selector:`#choice-${row.index}::after`, styles:{
      'content':JSON.stringify(`${row.count} ${row.count === 1 ? 'vote' : 'votes'} · ${row.percent}%`),
      'position':'absolute', 'right':'12px', 'top':'50%', 'transform':'translateY(-50%)',
      'font-size':'12px', 'font-weight':'400', 'color':'#e2d5f5', 'pointer-events':'none',
    }},
  ])]};
}
