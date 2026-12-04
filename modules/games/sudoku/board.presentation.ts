export const boardPresentation=(selected:number,editable:boolean)=>({keyframes:{},rules:[
  {selector:'#sudoku-grid button',styles:{position:'relative',width:'100%',height:'0px','min-height':'0px',padding:'0px','padding-bottom':'calc(100% - 2px)',margin:'0px',border:'1px solid #ffffff14','border-radius':'3px','font-size':'0px','background-color':'#ffffff08','background-image':'linear-gradient(135deg, #ffffff1f 0%, #ffffff05 100%)','backdrop-filter':'blur(12px)'}},
  {selector:'#sudoku-grid button::after',styles:{content:'""',position:'absolute',inset:'0px',display:'flex','align-items':'center','justify-content':'center','font-size':'16px','line-height':'20px',color:'#b8e4ff','pointer-events':'none'}},
  ...Array.from({length:9},(_,i)=>({selector:`#sudoku-grid button[data-value="${i+1}"]::after`,styles:{content:JSON.stringify(String(i+1))}})),
  {selector:'#sudoku-grid button[data-given="true"]::after',styles:{color:'#eee8ff','font-weight':'700'}},
  {selector:'#sudoku-grid button[data-right="true"]',styles:{'border-right-color':'#c4b5fda0','border-right-width':'2px'}},
  {selector:'#sudoku-grid button[data-bottom="true"]',styles:{'border-bottom-color':'#c4b5fda0','border-bottom-width':'2px'}},
  {selector:'#sudoku-grid button[data-conflict="true"]',styles:{'background-color':'#ef727240'}},
  {selector:'#sudoku-grid button[data-conflict="true"]::after',styles:{color:'#ffb2a8'}},
  {selector:'#sudoku-grid button[data-selected="true"]',styles:{'border-color':'#9fd5ff','box-shadow':'inset 0 0 0 1px #9fd5ff'}},
  {selector:'#sudoku-grid button:disabled',styles:{opacity:'1',cursor:'default'}},
  {selector:'button:focus-visible',styles:{outline:'none','box-shadow':'inset 0 0 0 2px #ffffff'}},
  {selector:'button:hover:not(:disabled)',styles:{'background-color':'#ffffff24'}},
  ...(editable?Array.from({length:10},(_,value)=>[
    {selector:`.sudoku-card:has(#number-${value}:disabled) #cell-${selected}::after`,styles:{content:JSON.stringify(value?String(value):''),color:'#b8e4ff','font-weight':'400'}},
    {selector:`.sudoku-card:has(#number-${value}:disabled) button`,styles:{'pointer-events':'none'}},
  ]).flat():[]),
]});
