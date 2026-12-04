export const userSelectorPresentation = [
    {selector:'#user-trigger, #user-query',styles:{'background-color':'#bf9ef115','border-color':'#bf9ef147'}},
    {selector:'#user-trigger:hover, #user-query:hover',styles:{'background-color':'#bf9ef124'}},
    {selector:'.choice',styles:{'background-color':'transparent'}},
    {selector:'.choice:hover',styles:{'background-color':'#bf9ef124'}},
    {selector:'#user-trigger::after',styles:{
      'content':'""','position':'absolute','right':'13px','bottom':'13px','width':'6px','height':'6px',
      'border-right':'1.5px solid #ada8b9','border-bottom':'1.5px solid #ada8b9',
      'transform':'rotate(45deg)','pointer-events':'none',
    }},
    {selector:'#user-results:empty',styles:{display:'none'}},
];
