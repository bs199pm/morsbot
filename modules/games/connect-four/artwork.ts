import type {GameArtwork} from '../registration.js';

export const artwork:GameArtwork = {
  cells: ['.......','.......','...r...','..yry..','.yryr..','ryyryr.'].join('').split('').map(mark => ({
    symbol:'',kind:mark === 'r' ? 'red' : mark === 'y' ? 'yellow' : 'empty',
  })),
  rules: [
    {selector:'#connect_four-art .board',styles:{
      'width':'140px','height':'120px','left':'calc(50% - 70px)','top':'8px',
      'grid-template-columns':'repeat(7, 1fr)','gap':'4px','padding':'8px',
      'background-image':'linear-gradient(135deg, #507cba 0%, #2c4f80 100%)',
      'border':'1px solid #93baff50','border-radius':'8px','transform':'rotate(9deg)',
      'box-shadow':'0 4px 0 #1b3658, 0 10px 20px #00000040',
    }},
    {selector:'#connect_four-art .cell',styles:{
      'border-radius':'999px','background-color':'#152538','box-shadow':'inset 0 2px 3px #00000066',
    }},
    {selector:'#connect_four-art .red',styles:{'background-color':'#f1817b','box-shadow':'inset 0 2px 0 #ffffff40, 0 1px 2px #00000066'}},
    {selector:'#connect_four-art .yellow',styles:{'background-color':'#f4cd70','box-shadow':'inset 0 2px 0 #ffffff50, 0 1px 2px #00000066'}},
  ],
};
