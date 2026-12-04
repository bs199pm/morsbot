import type {Orientation,Side} from './rules.js';
export const boardPresentation=(tool:'move'|Orientation,side:Side=0)=>{
const color=side===0?'#f7a798':'#c4b5fd';
// Split the board at the midpoints between junctions, including its outer edges.
const boundary=(i:number)=>i===0?'0px':`calc(${(i+0.5)*100/9}% + ${(i+0.5)*4/9-2}px)`;
const center=(i:number)=>i===0?'calc(66.666667% - 0.666667px)':i===7?'calc(33.333333% + 0.666667px)':'50%';
return {keyframes:{},rules:[
  {selector:'.board',styles:{position:'relative'}},
  {selector:'.player[data-side="0"]',styles:{'box-shadow':'inset 3px 0 0 #f7a798'}},
  {selector:'.player[data-side="1"]',styles:{'box-shadow':'inset 3px 0 0 #c4b5fd'}},
  {selector:'.player[data-side="0"][data-active="true"]',styles:{'border-color':'#f7a798'}},
  {selector:'.player[data-side="1"][data-active="true"]',styles:{'border-color':'#c4b5fd'}},
  {selector:'.sq',styles:{display:'flex','align-items':'center','justify-content':'center',margin:'0px',padding:'0px','min-height':'0px','min-width':'0px',border:'1px solid #ffffff18','border-radius':'3px','background-color':'#ffffff0d','font-size':'20px','line-height':'22px',color:'#ffffff'}},
  {selector:'.sq.p0',styles:{color:'#f7a798'}},
  {selector:'.sq.p1',styles:{color:'#c4b5fd'}},
  {selector:'.sq.goal0',styles:{'background-color':'#f7a79826','border-color':'#f7a79870'}},
  {selector:'.sq.goal1',styles:{'background-color':'#c4b5fd26','border-color':'#c4b5fd70'}},
  {selector:'.sq.target',styles:{'background-color':'#9be0b020','border-color':'#9be0b0',cursor:'pointer'}},
  {selector:'.wall',styles:{'background-color':'#e7bd7b','border-radius':'3px','z-index':'2','pointer-events':'none'}},
  {selector:'.wall.p0',styles:{'background-color':'#f7a798'}},
  {selector:'.wall.p1',styles:{'background-color':'#c4b5fd'}},
  {selector:'.wall-slot',styles:{position:'absolute','max-width':'none','min-height':'0px',margin:'0px',padding:'0px',border:'0px','border-radius':'0px','background-color':'transparent','font-size':'0px','line-height':'0px','z-index':'3',cursor:'pointer'}},
  {selector:'.wall-slot:disabled',styles:{opacity:'1','pointer-events':'auto',cursor:'not-allowed'}},
  {selector:'.wall-slot:hover, .wall-slot:focus-visible',styles:{'background-color':'transparent',outline:'none','z-index':'4'}},
  {selector:'.wall-slot::after',styles:{position:'absolute',transform:'translate(-50%, -50%)',width:tool==='h'?'54.666667px':'4px',height:tool==='v'?'54.666667px':'4px','background-color':color,'border-radius':'2px','box-shadow':'0 0 0 1px #ffffff80','pointer-events':'none','max-width':'none'}},
  {selector:'.wall-slot:hover::after, .wall-slot:focus-visible::after',styles:{content:'""'}},
  {selector:'.wall-slot:disabled::after',styles:{'background-color':'#92929c','box-shadow':'0 0 0 1px #ffffff40'}},
  {selector:'.board:has(.wall-slot:hover) .wall-slot:focus-visible:not(:hover)::after',styles:{content:'none'}},
  {selector:'.controls button[aria-pressed="true"]',styles:{'border-color':color,'background-color':color+'20'}},
  {selector:'.controls button:hover:not(:disabled), .sq.target:hover',styles:{'background-color':'#ffffff24'}},
  {selector:'.controls button:focus-visible, .sq.target:focus-visible',styles:{outline:'2px solid #ffffff','outline-offset':'1px'}},
  ...Array.from({length:9},(_,i)=>[
    {selector:`.r${i}`,styles:{'grid-row':String(i*2+1)}},
    {selector:`.c${i}`,styles:{'grid-column':String(i*2+1)}},
    {selector:`.h.r${i}`,styles:{'grid-row':String(i*2+2)}},
    {selector:`.h.c${i}`,styles:{'grid-column':`${i*2+1} / span 3`}},
    {selector:`.v.r${i}`,styles:{'grid-row':`${i*2+1} / span 3`}},
    {selector:`.v.c${i}`,styles:{'grid-column':String(i*2+2)}},
  ]).flat(),
  ...Array.from({length:8},(_,i)=>[
    {selector:`.wall-slot.wr${i}`,styles:{top:boundary(i),bottom:boundary(7-i)}},
    {selector:`.wall-slot.wc${i}`,styles:{left:boundary(i),right:boundary(7-i)}},
    {selector:`.wall-slot.wr${i}::after`,styles:{top:center(i)}},
    {selector:`.wall-slot.wc${i}::after`,styles:{left:center(i)}},
  ]).flat(),
]};};
