import type {GameArtwork} from '../registration.js';

export const artwork:GameArtwork = {
  cells:Array.from({length:49},(_,index) => {
    const row = Math.floor(index/7), column = index%7;
    const kind = row%2 === 0 && column%2 === 0 ? 'dot' : row%2 && column%2 ? (row === 1 && column === 1 ? 'coral-box' : row === 3 && column === 3 ? 'purple-box' : 'empty') : row%2 === 0 ? 'horizontal' : 'vertical';
    return {symbol:'',kind};
  }),
  rules:[
    {selector:'#dots_and_boxes-art .board',styles:{
      'width':'116px','height':'116px','left':'calc(50% - 58px)','top':'12px',
      'grid-template-columns':'6px 1fr 6px 1fr 6px 1fr 6px','grid-template-rows':'6px 1fr 6px 1fr 6px 1fr 6px',
    }},
    {selector:'#dots_and_boxes-art .dot',styles:{'border-radius':'999px','background-color':'#e6e1ed'}},
    {selector:'#dots_and_boxes-art .horizontal',styles:{'height':'3px','align-self':'center','background-color':'#f7a79890'}},
    {selector:'#dots_and_boxes-art .vertical',styles:{'width':'3px','justify-self':'center','background-color':'#c4b5fd90'}},
    {selector:'#dots_and_boxes-art .coral-box',styles:{'margin':'3px','border-radius':'4px','background-color':'#f7a79840'}},
    {selector:'#dots_and_boxes-art .purple-box',styles:{'margin':'3px','border-radius':'4px','background-color':'#c4b5fd40'}},
  ],
};
