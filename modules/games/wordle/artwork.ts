import type {GameArtwork} from '../registration.js';
export const artwork:GameArtwork={cells:[...'WORDS'].map((symbol,i)=>({symbol,kind:i===0||i===3?'correct':i===1?'present':'absent'})),rules:[
  {selector:'#wordle-art .board',styles:{width:'208px',height:'38px',left:'calc(50% - 104px)',top:'22px','grid-template-columns':'repeat(5, 1fr)',gap:'4px',transform:'rotate(-8deg)'}},
  {selector:'#wordle-art .cell',styles:{'background-color':'#3a3a3c',border:'1px solid #ffffff40','border-radius':'3px',color:'#ffffff','font-size':'24px','font-weight':'700'}},
  {selector:'#wordle-art .correct',styles:{'background-color':'#538d4e'}},
  {selector:'#wordle-art .present',styles:{'background-color':'#b59f3b'}},
]};
