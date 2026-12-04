import type {GameChoice} from './registration.js';

const artworkRules=(games:readonly GameChoice[])=>{
  const shared=new Map<string,{selector:string;styles:Record<string,string>}>();
  for(const game of games)for(const rule of game.artwork.rules){
    const {left,top,transform,'transform-origin':origin,...boardStyles}=rule.styles;
    const styles=rule.selector===`#${game.id}-art .board`
      ? boardStyles : rule.styles;
    const selector=rule.selector.replaceAll('.cell','span'),key=JSON.stringify(styles),existing=shared.get(key);
    if(existing)existing.selector+=', '+selector;else shared.set(key,{selector,styles});
  }
  return [...shared.values()];
};

export const pickerPresentation = (games:readonly GameChoice[]) => ({
  keyframes: {spin: [{offset:0,styles:{transform:'rotate(0deg)'}},{offset:100,styles:{transform:'rotate(360deg)'}}]},
  rules: [
    // Shared rules keep the game cards within the private reply size budget.
    {selector:'.game-art',styles:{position:'relative',width:'100%',height:'100%','pointer-events':'none'}},
    {selector:'.game-title',styles:{'text-align':'center','font-size':'13px','font-weight':'600','line-height':'18px'}},
    {selector:'.modes',styles:{display:'flex',gap:'4px','flex-shrink':'0'}},
    {selector:'.game-art .board',styles:{position:'absolute',display:'grid','box-sizing':'border-box','max-width':'none',left:'50%',top:'50%',transform:'translate(-50%, -50%) scale(0.5)','transform-origin':'center'}},
    {selector:'.mode-button',styles:{'min-width':'30px','min-height':'26px',margin:'0px',padding:'3px 6px',border:'1px solid #ffffff26','border-radius':'6px',color:'#ffffff','font-family':'inherit','font-size':'12px','font-weight':'600','line-height':'18px',cursor:'pointer'}},
    {selector:'.game-tile',styles:{position:'relative',display:'grid','grid-template-rows':'18px minmax(0px, 1fr) 26px',gap:'4px',padding:'8px',height:'140px','min-width':'0px','border-radius':'10px',overflow:'hidden','background-color':'#00000020','background-image':'linear-gradient(135deg, #ffffff1f 0%, #ffffff05 60%, #ffffff0d 100%)','backdrop-filter':'blur(12px)','box-shadow':'inset 0 0 0 1px #ffffff26, inset 0 1px 0 #ffffff24'}},
    {selector:'.game-footer',styles:{display:'flex','align-items':'center','justify-content':'center'}},
    {selector:'.games',styles:{'grid-template-columns':'repeat(4, minmax(0px, 1fr))'}},
    {selector:'.games',max_width:520,styles:{'grid-template-columns':'repeat(3, minmax(0px, 1fr))'}},
    {selector:'.games',max_width:380,styles:{'grid-template-columns':'repeat(2, minmax(0px, 1fr))'}},
    {selector:'.game-art span',styles:{display:'flex','align-items':'center','justify-content':'center','min-width':'0px','min-height':'0px'}},
    ...artworkRules(games),
    {selector:'.game-tile:has(button:hover) .game-art, .game-tile:focus-within .game-art',styles:{'opacity':'0.8','filter':'blur(1px)'}},
    {selector:'button',styles:{'border-color':'#ffffff26','background-color':'#00000066'}},
    {selector:'button:hover',styles:{'border-color':'#ffffff66','background-color':'#ffffff08'}},
    {selector:'button:focus-visible',styles:{'outline':'none','border-color':'#ffffff','box-shadow':'inset 0 0 0 2px #ffffff'}},
    {selector:'.solo-start',styles:{'background-color':'transparent'}},
    {selector:'.solo-start:hover',styles:{'background-color':'#ffffff08'}},
    // Action buttons use the desktop's immediate disabled/busy state. Generic
    // click events queue instead, so the picker deliberately uses [action].
    {selector:'.games:has(button:disabled) button',styles:{'pointer-events':'none','cursor':'not-allowed','opacity':'0.5'}},
    {selector:'.game-tile:has(button:disabled) .game-art',styles:{'opacity':'0.5','filter':'blur(1px)'}},
    {selector:'.game-tile:has(button:disabled)::after',styles:{
      'content':'""','position':'absolute','left':'calc(50% - 12px)','top':'calc(50% - 12px)',
      'width':'24px','height':'24px','border':'3px solid #ffffff40','border-top-color':'#ffffff',
      'border-radius':'999px','animation':'spin 1000ms linear infinite','pointer-events':'none',
    }},
  ],
});
