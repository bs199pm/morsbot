// Native action buttons disable the selected cell before submitting. An empty
// disabled cell is a pending move; occupied cells and finished boards are not.
const pending = '.ttt-card[data-stage="playing"]:has(#ttt-board button[data-mark=""]:disabled)';
const pendingX = '.ttt-card[data-stage="playing"][data-turn="X"] #ttt-board button[data-mark=""]:disabled';
const pendingO = '.ttt-card[data-stage="playing"][data-turn="O"] #ttt-board button[data-mark=""]:disabled';

export const boardPresentation = {
  keyframes: {},
  rules: [
    {selector:'.player',styles:{'background-color':'#ffffff04','border-color':'#ffffff18','box-shadow':'inset 0 1px 0 #ffffff0d'}},
    {selector:'.player[data-active="true"][data-mark="X"]',styles:{'background-color':'#f7a7980d','border-color':'#f7a79866'}},
    {selector:'.player[data-active="true"][data-mark="O"]',styles:{'background-color':'#c4b5fd0d','border-color':'#c4b5fd66'}},
    {selector:'[data-mark="X"] .avatar',styles:{'color':'#f7a798','background-color':'#f7a79820'}},
    {selector:'[data-mark="O"] .avatar',styles:{'color':'#ddd3ff','background-color':'#c4b5fd20'}},
    {selector:'#ttt-board button',styles:{
      'background-color':'transparent','background-image':'linear-gradient(135deg, #ffffff12 0%, #ffffff04 100%)',
      'border-color':'#ffffff20','box-shadow':'inset 0 1px 0 #ffffff14, 0 3px 8px #00000020','color':'#f7a798','cursor':'pointer',
    }},
    {selector:'#ttt-board button:disabled',styles:{'opacity':'1','cursor':'default'}},
    {selector:`#ttt-board button[data-mark="O"], ${pendingO}`,styles:{'color':'#c4b5fd'}},
    {selector:'#ttt-board button[data-winning="true"]',styles:{'border-color':'#f7a79899','background-image':'linear-gradient(135deg, #f7a79826 0%, #f7a7980d 100%)'}},
    {selector:'#ttt-board button[data-winning="true"][data-mark="O"]',styles:{'border-color':'#c4b5fd99','background-image':'linear-gradient(135deg, #c4b5fd26 0%, #c4b5fd0d 100%)'}},
    {selector:'#ttt-board button:hover:not(:disabled)',styles:{'border-color':'#ffffff50','background-image':'linear-gradient(135deg, #ffffff20 0%, #ffffff0a 100%)'}},
    {selector:'button:focus-visible',styles:{'outline':'none','box-shadow':'inset 0 0 0 2px #c4b5fd'}},
    {selector:`#ttt-board button[data-mark="X"]::before, #ttt-board button[data-mark="X"]::after, ${pendingX}::before, ${pendingX}::after`,styles:{
      'content':'""','position':'absolute','width':'36px','height':'5px','left':'calc(50% - 18px)','top':'calc(50% - 2.5px)',
      'border-radius':'999px','background-color':'currentColor','transform':'rotate(45deg)','pointer-events':'none',
    }},
    {selector:`#ttt-board button[data-mark="X"]::after, ${pendingX}::after`,styles:{'transform':'rotate(-45deg)'}},
    {selector:`#ttt-board button[data-mark="O"]::before, ${pendingO}::before`,styles:{
      'content':'""','position':'absolute','width':'32px','height':'32px','left':'calc(50% - 16px)','top':'calc(50% - 16px)',
      'box-sizing':'border-box','border':'3px solid currentColor','border-radius':'999px','pointer-events':'none',
    }},
    {selector:'.pending-status',styles:{'display':'none'}},
    {selector:`${pending} .confirmed-status`,styles:{'display':'none'}},
    {selector:`${pending} .pending-status`,styles:{'display':'inline'}},
    {selector:`${pending} #ttt-board button`,styles:{'pointer-events':'none'}},
    {selector:`${pending} .player[data-active="true"]`,styles:{'background-color':'#ffffff04','border-color':'#ffffff18'}},
    {selector:`${pending} .player[data-active="false"][data-mark="X"]`,styles:{'background-color':'#f7a7980d','border-color':'#f7a79866'}},
    {selector:`${pending} .player[data-active="false"][data-mark="O"]`,styles:{'background-color':'#c4b5fd0d','border-color':'#c4b5fd66'}},
    {selector:'#play-bot, #join-game',styles:{'background-color':'#9040ef','border-color':'transparent'}},
    {selector:'#play-bot:hover, #join-game:hover',styles:{'background-color':'#a25bf2'}},
    {selector:'#play-player',styles:{'background-color':'#ffffff08','border-color':'#ffffff24'}},
    {selector:'#play-player:hover',styles:{'background-color':'#ffffff12'}},
  ],
};
