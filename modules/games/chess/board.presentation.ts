export const symbols:Record<string,string>={P:'\u2659',N:'\u2658',B:'\u2657',R:'\u2656',Q:'\u2655',K:'\u2654',p:'\u265f',n:'\u265e',b:'\u265d',r:'\u265c',q:'\u265b',k:'\u265a'};
export type Preview={id:string;turn:string;changes:{index:number;symbol:string;owner:string}[]};
export const boardPresentation=(previews:Preview[])=>({keyframes:{},rules:[
  {selector:'.player',styles:{'background-color':'#ffffff04','border-color':'#ffffff18'}},
  {selector:'.player[data-active="true"][data-side="w"]',styles:{'background-color':'#f7a7980d','border-color':'#f7a79880'}},
  {selector:'.player[data-active="true"][data-side="b"]',styles:{'background-color':'#c4b5fd0d','border-color':'#c4b5fd80'}},
  {selector:'#strategy-board button',styles:{'font-size':'0px','position':'relative','width':'100%','height':'0px','min-height':'0px','padding':'0px','padding-bottom':'calc(100% - 2px)','margin':'0px','border':'1px solid #ffffff14','border-radius':'4px','backdrop-filter':'blur(12px)','background-color':'transparent','background-image':'linear-gradient(135deg, #ffffff1f 0%, #ffffff0d 100%)','color':'#f7a798'}},
  {selector:'#strategy-board button[data-dark="true"]',styles:{'background-image':'linear-gradient(135deg, #00000040 0%, #ffffff04 100%)'}},
  {selector:'#strategy-board button[data-owner="b"]',styles:{'color':'#c4b5fd'}},
  {selector:'#strategy-board button:disabled',styles:{'opacity':'1','cursor':'default'}},
  {selector:'#strategy-board button[data-selected="true"]',styles:{'border-color':'#ffffff','box-shadow':'inset 0 0 0 1px #ffffff80'}},
  {selector:'#strategy-board button[data-target="true"]',styles:{'border-color':'#9be0b0','background-color':'#9be0b020'}},
  {selector:'button:hover:not(:disabled)',styles:{'background-color':'#ffffff20'}},
  {selector:'button:focus-visible',styles:{'outline':'none','box-shadow':'inset 0 0 0 2px #ffffff'}},
  {selector:'#strategy-board button::after',styles:{content:'""',position:'absolute',inset:'0px',display:'flex','align-items':'center','justify-content':'center','font-family':'"Segoe UI Symbol", sans-serif','font-size':'26px','line-height':'28px','pointer-events':'none'}},
  ...Object.entries(symbols).map(([piece,symbol])=>({selector:`#strategy-board button[data-piece="${piece}"]::after`,styles:{content:JSON.stringify(symbol)}})),
  ...previews.flatMap(preview=>{
    const pending=`.strategy-card:has(#${preview.id}:disabled)`;
    return [
      {selector:`${pending} button`,styles:{'pointer-events':'none'}},
      {selector:`${pending} .player`,styles:{'background-color':'#ffffff04','border-color':'#ffffff18'}},
      ...(preview.turn?[{selector:`${pending} .player[data-side="${preview.turn}"]`,styles:{'border-color':preview.turn==='w'?'#f7a79880':'#c4b5fd80'}}]:[]),
      ...preview.changes.flatMap(change=>[
        {selector:`${pending} #square-${change.index}::after`,styles:{'content':JSON.stringify(change.symbol),'color':change.owner==='b'?'#c4b5fd':'#f7a798','pointer-events':'none'}},
      ]),
    ];
  }),
]});
