import type {GameArtwork} from '../registration.js';
export const artwork:GameArtwork={
  cells:Array.from({length:25},(_,i)=>({kind:[5,6,7,18,23].includes(i)?'ship':i===2?'hit':'sea',symbol:i===2?'\u00d7':''})),
  rules:[
    {selector:'#battleship-art .board',styles:{width:'120px',height:'120px',left:'calc(50% - 60px)',top:'8px','grid-template-columns':'repeat(5, 1fr)',gap:'3px',transform:'rotate(-10deg)'}},
    {selector:'#battleship-art .cell',styles:{'background-color':'#80d7ff18','border':'1px solid #80d7ff24','border-radius':'3px','color':'#ffb3a4','font-size':'22px'}},
    {selector:'#battleship-art .ship',styles:{'background-color':'#9ce2ee90'}},
  ]};
