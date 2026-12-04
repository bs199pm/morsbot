import type {GameArtwork} from '../registration.js';
export const artwork:GameArtwork={
 cells:Array.from({length:16},(_,i)=>({kind:(Math.floor(i/4)+i%4)%2?'dark':'light',symbol:['\u265c','\u265e','\u265d','\u265b','\u265f','','\u265f','','','','','\u2659','\u2656','\u2658','\u2657','\u2655'][i]??''})),
 rules:[
  {selector:'#chess-art .board',styles:{width:'116px',height:'116px',left:'calc(50% - 58px)',top:'8px','grid-template-columns':'repeat(4, 1fr)',gap:'2px',transform:'rotate(-10deg)'}},
  {selector:'#chess-art .cell',styles:{'font-family':'"Segoe UI Symbol", sans-serif','font-size':'24px',color:'#ddd3ff','border-radius':'3px','background-color':'#ffffff18'}},
  {selector:'#chess-art .dark',styles:{'background-color':'#00000040'}},
 ]};
