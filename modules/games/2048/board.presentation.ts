import type {Board,Direction} from './rules.js';
const colors=['#ffffff0d','#ddd7f22e','#c4b5fd40','#a590ee55','#f4ba7060','#f4a16e70','#f28b6a80','#eac26470','#ebc85b80','#edd35890','#d7bd4099','#cfad2899'];
export const tileColor=(value:number)=>colors[Math.min(colors.length-1,value?Math.log2(value):0)];
export const boardPresentation=(previews:{direction:Direction;board:Board}[])=>({keyframes:{},rules:[
  {selector:'.score',styles:{'margin-left':'auto','flex-shrink':'0','font-size':'12px','line-height':'16px',color:'#ffdc9b'}},
  {selector:'.tile',styles:{position:'relative',display:'flex','align-items':'center','justify-content':'center',height:'56px','min-width':'0px','font-size':'22px','font-weight':'700','line-height':'28px',color:'#ffffff',border:'1px solid #ffffff24','border-radius':'8px','background-color':'#ffffff0d','background-image':'linear-gradient(135deg, #ffffff18 0%, #ffffff04 100%)','backdrop-filter':'blur(12px)'}},
  ...Array.from({length:17},(_,i)=>({selector:`.tile[data-value="${2**(i+1)}"]`,styles:{'background-color':tileColor(2**(i+1)),...(i>=12?{'font-size':'15px'}:i>=9?{'font-size':'18px'}:{})}})),
  {selector:'button:focus-visible',styles:{outline:'none','box-shadow':'inset 0 0 0 2px #ffffff'}},
  {selector:'button:hover:not(:disabled)',styles:{'background-color':'#ffffff24'}},
  ...previews.flatMap(preview=>{
    const pending=`.merge-card:has(#slide-${preview.direction}:disabled)`;
    return [
      {selector:`${pending} button`,styles:{'pointer-events':'none'}},
      {selector:`${pending} .score`,styles:{'font-size':'0px'}},
      {selector:`${pending} .score::after`,styles:{content:JSON.stringify(`Score ${preview.board.score}`),'font-size':'12px'}},
      ...preview.board.cells.flatMap((value,i)=>[
        {selector:`${pending} #tile-${i}`,styles:{'font-size':'0px','background-color':tileColor(value)}},
        {selector:`${pending} #tile-${i}::after`,styles:{content:JSON.stringify(value?String(value):''),position:'absolute',inset:'0px',display:'flex','align-items':'center','justify-content':'center','font-size':value>=8192?'15px':value>=1024?'18px':'22px'}},
      ]),
    ];
  }),
]});
