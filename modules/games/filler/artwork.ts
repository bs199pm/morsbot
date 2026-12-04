import type {GameArtwork} from '../registration.js';
import {palette} from './rules.js';
export const artwork:GameArtwork={
  cells:[0,0,1,2,0,4,5,1,3,5,4,4,2,1,4,4].map(color=>({kind:`color-${color}`,symbol:''})),
  rules:[
    {selector:'#filler-art .board',styles:{width:'116px',height:'116px',left:'calc(50% - 58px)',top:'8px','grid-template-columns':'repeat(4, 1fr)',gap:'3px',transform:'rotate(-8deg)'}},
    {selector:'#filler-art .cell',styles:{'border-radius':'3px'}},
    ...palette.map((color,i)=>({selector:`#filler-art .color-${i}`,styles:{'background-color':color.hex}})),
  ],
};
