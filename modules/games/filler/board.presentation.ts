import {palette,type Board,position} from './rules.js';
export type Preview={color:number;board:Board};
export const boardPresentation=(previews:Preview[])=>({keyframes:{},rules:[
  {selector:'.filler-card p',styles:{'font-size':'12px','line-height':'18px'}},
  {selector:'.player',styles:{'background-color':'#ffffff04','border-color':'#ffffff26'}},
  {selector:'.player[data-active="true"]',styles:{'background-color':'#ffffff10','border-color':'#ffffffa0'}},
  {selector:'.score',styles:{'font-size':'18px','font-weight':'700','line-height':'24px'}},
  {selector:'.tile',styles:{position:'relative',height:'0px','padding-bottom':'100%','border-radius':'3px','background-image':'linear-gradient(135deg, #ffffff24 0%, #ffffff00 80%)'}},
  {selector:'.previous',styles:{position:'absolute',inset:'0px',display:'grid','grid-template-columns':'repeat(8, minmax(0px, 1fr))',gap:'2px',opacity:'0','pointer-events':'none'}},
  {selector:'.tile.recent',styles:{'box-shadow':'inset 0 0 0 2px #ffffffa0'}},
  {selector:'.tile::after',styles:{content:'""',position:'absolute',inset:'0px',display:'flex','align-items':'center','justify-content':'center','font-size':'12px','font-weight':'700'}},
  {selector:'.tile[data-owner="0"]::after',styles:{content:'"1"'}},
  {selector:'.tile[data-owner="1"]::after',styles:{content:'"2"'}},
  {selector:'.color',styles:{'min-height':'30px',padding:'4px','border':'1px solid #ffffff40','border-radius':'6px','font-size':'12px','line-height':'18px','font-weight':'600'}},
  ...palette.map((color,i)=>({selector:`[data-color="${i}"]`,styles:{'background-color':color.hex,color:color.ink}})),
  {selector:'.color:disabled',styles:{opacity:'0.4',cursor:'default'}},
  {selector:'.color:hover:not(:disabled)',styles:{filter:'brightness(1.15)'}},
  {selector:'button:focus-visible',styles:{outline:'2px solid #ffffff','outline-offset':'2px'}},
  ...previews.flatMap(({color,board})=>{
    const pending=`.filler-card:has(#color-${color}:disabled)`,p=position(board),side=1-board.turn;
    const tiles=[`${pending} .tile[data-owner="${side}"]`,`${pending} .tile[data-capture="${color}"]`];
    return [
      {selector:`${pending} button`,styles:{'pointer-events':'none'}},
      {selector:`${pending} .player`,styles:{'background-color':'#ffffff04','border-color':'#ffffff26'}},
      ...(p.end===null?[{selector:`${pending} .player[data-side="${board.turn}"]`,styles:{'background-color':'#ffffff10','border-color':'#ffffffa0'}}]:[]),
      {selector:tiles.join(', '),styles:{'background-color':palette[color].hex,color:palette[color].ink}},
      {selector:tiles.map(s=>s+'::after').join(', '),styles:{content:JSON.stringify(String(side+1))}},
      {selector:`${pending} .player[data-side="${side}"] .score`,styles:{'font-size':'0px'}},
      {selector:`${pending} .player[data-side="${side}"] .score::after`,styles:{content:JSON.stringify(String(p.scores[side])),'font-size':'18px'}},
      {selector:`${pending} .hint`,styles:{'font-size':'0px','line-height':'0px'}},
      {selector:`${pending} .hint::after`,styles:{content:JSON.stringify(p.end===null?'Waiting for the other player…':'Finishing game…'),'font-size':'12px','line-height':'18px'}},
    ];
  }),
]});
