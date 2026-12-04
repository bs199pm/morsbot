// Include once in the containing card's root presentation. Component classes
// are consumed by the compiler; this attribute survives in the rendered control.
const toggle = '[data-control="toggle"]';
const on = `${toggle}:checked, ${toggle}[aria-checked="true"]`;
export const togglePresentation: {selector: string; styles: Record<string, string>}[] = [
  {selector: on, styles: {'background-image': 'linear-gradient(0deg, #9040ef 0%, #9040ef 100%)', 'border-color': '#bf9ef1'}},
  {selector: `${toggle}::before`, styles: {
    content: '""', position: 'absolute', left: '3px', top: '3px', width: '16px', height: '16px',
    'border-radius': '26px', 'background-color': '#f6f3fc', transition: 'transform 150ms ease', 'pointer-events': 'none',
  }},
  {selector: `${toggle}:checked::before, ${toggle}[aria-checked="true"]::before`, styles: {transform: 'translateX(36px)'}},
  {selector: `${toggle}::after`, styles: {
    content: '"Off"', position: 'absolute', left: '27px', top: '3px', color: '#f6f3fc',
    'font-size': '11px', 'font-weight': '600', 'line-height': '16px', 'pointer-events': 'none',
  }},
  {selector: `${toggle}:checked::after, ${toggle}[aria-checked="true"]::after`, styles: {content: '"On"', left: '7px'}},
  {selector: `${toggle}:focus-visible`, styles: {outline: 'none', 'border-color': '#9040ef', 'box-shadow': '0 0 0 3px #9040ef80'}},
  {selector: `${toggle}:disabled`, styles: {opacity: '0.5', 'pointer-events': 'none'}},
];
