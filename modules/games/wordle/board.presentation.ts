export const boardPresentation=(length:number,row=0)=>({keyframes:{},rules:[
  {selector:'.wordle-board',styles:{width:`${length*39-3}px`,'grid-template-columns':`repeat(${length}, minmax(0px, 1fr))`}},
  {selector:'.letter',styles:{display:'flex','align-items':'center','justify-content':'center',height:'36px','min-width':'0px',border:'1px solid #ffffff40','border-radius':'3px','font-size':'20px','font-weight':'700','line-height':'26px','background-color':'#ffffff08',color:'#ffffff'}},
  {selector:'.key',styles:{display:'flex','align-items':'center','justify-content':'center',width:'18px',height:'22px','border-radius':'3px','font-size':'11px','font-weight':'700','background-color':'#ffffff20',color:'#ffffff'}},
  {selector:'.entry',styles:{top:`${row*39}px`}},
  // Courier's 12px glyph plus 27px spacing matches the 39px tile pitch.
  // Extra input width keeps the final letter visible; the row clips its trailing space.
  {selector:'.guess',styles:{width:`${length*39+16}px`,'max-width':'none',height:'36px','min-height':'0px',margin:'0px',padding:'0px 0px 0px 12px',border:'0px','border-radius':'0px','background-color':'transparent',color:'#ffffff','font-family':'"Courier New", monospace','font-size':'20px','font-weight':'700','line-height':'36px','letter-spacing':'27px','text-align':'left'}},
  {selector:'.letter.active',styles:{'border-color':'#a69ab8'}},
  {selector:'.wordle-board:focus-within .letter.active',styles:{'border-color':'#e4dcff','background-color':'#ffffff10'}},
  {selector:'.guess:focus-visible',styles:{outline:'none','box-shadow':'none'}},
  {selector:'.correct',styles:{'background-color':'#538d4e','border-color':'#538d4e'}},
  {selector:'.present',styles:{'background-color':'#b59f3b','border-color':'#b59f3b'}},
  {selector:'.absent',styles:{'background-color':'#3a3a3c','border-color':'#3a3a3c'}},
  {selector:'.key.unused',styles:{'background-color':'#d4cde1',color:'#20172f'}},
  {selector:'.key.absent',styles:{'background-color':'#211d2b',color:'#a39bab','text-decoration':'line-through'}},
  {selector:'button:hover:not(:disabled)',styles:{'background-color':'#ffffff24'}},
  {selector:'button:focus-visible',styles:{outline:'2px solid #ffffff','outline-offset':'2px'}},
  {selector:'.wordle-card:has(button:disabled) button',styles:{'pointer-events':'none',opacity:'0.5'}},
]});
