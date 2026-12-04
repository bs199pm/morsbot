import type {GameArtwork} from '../registration.js';
export const artwork:GameArtwork={cells:['1','','3','','5','','7','','9'].map(symbol=>({symbol,kind:'number'})),rules:[
  {selector:'#sudoku-art .board',styles:{width:'114px',height:'114px',left:'calc(50% - 57px)',top:'8px','grid-template-columns':'repeat(3, 1fr)',gap:'3px',transform:'rotate(-8deg)'}},
  {selector:'#sudoku-art .cell',styles:{'background-color':'#ffffff12',border:'1px solid #c4b5fd60','border-radius':'3px',color:'#eee8ff','font-size':'28px'}},
]};
