import type {GameArtwork} from '../registration.js';

export const artwork:GameArtwork = {
  cells: ['cross','ring','empty','empty','cross','ring','ring','empty','cross'].map(kind => ({
    kind, symbol:kind === 'cross' ? '×' : kind === 'ring' ? '○' : '',
  })),
  rules: [
    {selector:'#tic_tac_toe-art .board',styles:{
      'width':'114px','height':'114px','left':'calc(50% - 57px)','top':'10px',
      'grid-template-columns':'repeat(3, 1fr)','gap':'4px','transform':'rotate(-12deg)',
    }},
    {selector:'#tic_tac_toe-art .cell',styles:{
      'background-color':'#ffffff0d','border':'1px solid #ffffff14','border-radius':'6px',
      'font-size':'38px','font-weight':'500','line-height':'30px',
      'box-shadow':'0 3px 0 #15121980',
    }},
    {selector:'#tic_tac_toe-art .cross',styles:{'color':'#f7a798'}},
    {selector:'#tic_tac_toe-art .ring',styles:{'color':'#c4b5fd'}},
  ],
};
