import type {GameArtwork} from '../registration.js';
export const artwork:GameArtwork={
  cells:Array.from({length:9},(_,i)=>({symbol:i===1?'●':i===7?'●':'',kind:i===1?'opponent':i===7?'pawn':'empty'})),
  rules:[
    {selector:'#quoridor-art .board',styles:{width:'114px',height:'114px','grid-template-columns':'repeat(3, 1fr)',gap:'6px'}},
    {selector:'#quoridor-art .cell',styles:{'background-color':'#ffffff14','border-radius':'3px','font-size':'30px',color:'#f7a798'}},
    {selector:'#quoridor-art .opponent',styles:{color:'#c4b5fd'}},
    {selector:'#quoridor-art .board::after',styles:{content:'""',position:'absolute',top:'36px',left:'0px',width:'74px',height:'5px','background-color':'#e7bd7b','border-radius':'3px'}},
  ],
};
