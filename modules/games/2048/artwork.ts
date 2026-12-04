import type {GameArtwork} from '../registration.js';
export const artwork:GameArtwork={cells:['2','4','8','16'].map(symbol=>({symbol,kind:'number'})),rules:[
  {selector:'#twenty_forty_eight-art .board',styles:{width:'114px',height:'114px',left:'calc(50% - 57px)',top:'8px','grid-template-columns':'repeat(2, 1fr)',gap:'5px',transform:'rotate(8deg)'}},
  {selector:'#twenty_forty_eight-art .cell',styles:{'background-color':'#d9994660',border:'1px solid #ffd69260','border-radius':'6px',color:'#fff1d4','font-size':'28px','font-weight':'700'}},
]};
