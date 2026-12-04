// Full columns are disabled too; only a playable column can be pending.
const pending = '.connect-card[data-stage="playing"]:has(.column[data-playable="true"] button:disabled)';
export const boardPresentation = {
  keyframes: {},
  rules: [
    {selector:'.player',styles:{'background-color':'#ffffff04','border-color':'#ffffff10'}},
    {selector:'.player[data-active="true"][data-mark="X"]',styles:{'background-color':'#f1817b0d','border-color':'#f1817b80'}},
    {selector:'.player[data-active="true"][data-mark="O"]',styles:{'background-color':'#f4cd700d','border-color':'#f4cd7080'}},
    {selector:'[data-mark="X"] .avatar',styles:{'color':'#f7a29d','background-color':'#f1817b20'}},
    {selector:'[data-mark="O"] .avatar',styles:{'color':'#f4cd70','background-color':'#f4cd7020'}},
    {selector:'#connect-board .disc',styles:{'background-color':'#152538','box-shadow':'inset 0 2px 4px #00000080'}},
    {selector:'#connect-board .disc[data-mark="X"]',styles:{
      'background-image':'linear-gradient(135deg, #f7a29d 0%, #ed756f 100%)',
      'box-shadow':'inset 0 2px 0 #ffffff40, 0 1px 3px #00000066',
    }},
    {selector:'#connect-board .disc[data-mark="O"]',styles:{
      'background-image':'linear-gradient(135deg, #ffe09a 0%, #e8ba54 100%)',
      'box-shadow':'inset 0 2px 0 #ffffff50, 0 1px 3px #00000066',
    }},
    {selector:'#connect-board .disc[data-winning="true"]',styles:{'box-shadow':'inset 0 0 0 3px #fff5db, 0 0 0 2px #152538'}},
    {selector:'#connect-board button',styles:{'background-color':'transparent'}},
    {selector:'#connect-board button:disabled',styles:{'opacity':'1','cursor':'default'}},
    {selector:'#connect-board .column:has(button:hover:not(:disabled)) .disc[data-preview="X"], #connect-board .column:has(button:focus-visible:not(:disabled)) .disc[data-preview="X"]',styles:{
      'background-image':'linear-gradient(135deg, #f7a29d80 0%, #ed756f80 100%)','box-shadow':'inset 0 0 0 2px #f7a29d99',
    }},
    {selector:'#connect-board .column:has(button:hover:not(:disabled)) .disc[data-preview="O"], #connect-board .column:has(button:focus-visible:not(:disabled)) .disc[data-preview="O"]',styles:{
      'background-image':'linear-gradient(135deg, #ffe09a80 0%, #e8ba5480 100%)','box-shadow':'inset 0 0 0 2px #ffe09a99',
    }},
    {selector:'#connect-board .column[data-playable="true"]:has(button:disabled) .disc[data-preview="X"]',styles:{
      'background-image':'linear-gradient(135deg, #f7a29d 0%, #ed756f 100%)','box-shadow':'inset 0 2px 0 #ffffff40, 0 1px 3px #00000066',
    }},
    {selector:'#connect-board .column[data-playable="true"]:has(button:disabled) .disc[data-preview="O"]',styles:{
      'background-image':'linear-gradient(135deg, #ffe09a 0%, #e8ba54 100%)','box-shadow':'inset 0 2px 0 #ffffff50, 0 1px 3px #00000066',
    }},
    {selector:`${pending} #connect-board button`,styles:{'pointer-events':'none'}},
    {selector:`${pending} .player[data-active="true"]`,styles:{'background-color':'#ffffff04','border-color':'#ffffff10'}},
    {selector:`${pending} .player[data-active="false"][data-mark="X"]`,styles:{'background-color':'#f1817b0d','border-color':'#f1817b80'}},
    {selector:`${pending} .player[data-active="false"][data-mark="O"]`,styles:{'background-color':'#f4cd700d','border-color':'#f4cd7080'}},
    {selector:'button:focus-visible',styles:{'outline':'none','box-shadow':'inset 0 0 0 2px #f6f3fc'}},
    {selector:'#play-bot, #join-game',styles:{'background-color':'#9040ef','border-color':'transparent'}},
    {selector:'#play-bot:hover, #join-game:hover',styles:{'background-color':'#a25bf2'}},
    {selector:'#play-player',styles:{'background-color':'#ffffff08','border-color':'#ffffff24'}},
    {selector:'#play-player:hover',styles:{'background-color':'#ffffff12'}},
  ],
};
