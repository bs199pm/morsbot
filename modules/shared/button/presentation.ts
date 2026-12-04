export const buttonKeyframes = {spin: [
  {offset: 0, styles: {transform: 'rotate(0deg)'}},
  {offset: 100, styles: {transform: 'rotate(360deg)'}},
]};

export const buttonPresentation: {selector: string; styles: Record<string, string>}[] = [
  {selector: '[data-control="button"]', styles: {'background-color': '#bf9ef115', 'border-color': '#bf9ef147', color: '#f6f3fc', transition: 'background-color 150ms ease, border-color 150ms ease, box-shadow 150ms ease'}},
  {selector: '[data-control="button"][data-variant="primary"]', styles: {'background-color': '#9040ef'}},
  {selector: '[data-control="button"][data-variant="danger"]', styles: {'background-color': '#e3505018', 'border-color': '#ff888860', color: '#ffd2d2'}},
  {selector: '[data-control="button"]:hover:not(:disabled)', styles: {'background-color': '#bf9ef126'}},
  {selector: '[data-control="button"][data-variant="primary"]:hover:not(:disabled)', styles: {'background-color': '#a15af2'}},
  {selector: '[data-control="button"][data-variant="danger"]:hover:not(:disabled)', styles: {'background-color': '#e3505030'}},
  {selector: '[data-control="button"]:focus-visible', styles: {outline: 'none', 'border-color': '#9040ef', 'box-shadow': '0 0 0 3px #9040ef80'}},
  {selector: '[data-control="button"]:disabled', styles: {opacity: '0.5', cursor: 'not-allowed', 'pointer-events': 'none'}},
  {selector: '[data-control="button"][data-loading="true"]:disabled', styles: {opacity: '1'}},
  {selector: '[data-control="button"][data-loading="true"]:disabled::before', styles: {
    content: '""', display: 'inline-block', 'vertical-align': 'middle', width: '12px', height: '12px',
    'margin-right': '8px', border: '2px solid #ffffff40', 'border-top-color': '#f6f3fc',
    'border-radius': '999px', animation: 'spin 1000ms linear infinite',
  }},
];
