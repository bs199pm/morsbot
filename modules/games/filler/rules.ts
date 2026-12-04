export const columns=8,rows=7;
export type Side=0|1;
export type Board={cells:number[];owners:(Side|null)[];colors:[number,number];turn:Side};
export const palette=[
  {name:'Red',hex:'#f87989',ink:'#231019'},
  {name:'Yellow',hex:'#f4d36b',ink:'#29220c'},
  {name:'Purple',hex:'#b49aee',ink:'#221731'},
  {name:'Black',hex:'#394459',ink:'#ffffff'},
  {name:'Blue',hex:'#79baf3',ink:'#102237'},
  {name:'Green',hex:'#75d3af',ink:'#0b2b20'},
];
const corners=[(rows-1)*columns,columns-1];
function neighbors(index:number):number[]{
  const row=Math.floor(index/columns),col=index%columns;
  return [row>0?index-columns:-1,row<rows-1?index+columns:-1,col>0?index-1:-1,col<columns-1?index+1:-1].filter(i=>i>=0);
}
export function initialBoard(random:()=>number=Math.random):Board{
  const cells:number[]=[];
  for(let i=0;i<columns*rows;i++){
    // Separate adjacent colors so both corners begin with exactly one tile.
    const excluded=[i%columns?cells[i-1]:-1,i>=columns?cells[i-columns]:-1,i===corners[0]?cells[corners[1]]:-1];
    const choices=palette.map((_,c)=>c).filter(c=>!excluded.includes(c));
    cells.push(choices[Math.floor(random()*choices.length)]);
  }
  const owners:(Side|null)[]=cells.map(()=>null);owners[corners[0]]=0;owners[corners[1]]=1;
  return {cells,owners,colors:[cells[corners[0]],cells[corners[1]]],turn:0};
}
export function position(board:Board){
  const scores=[0,0];for(const owner of board.owners)if(owner!==null)scores[owner]++;
  const end:Side|'draw'|null=scores[0]+scores[1]<columns*rows?null:scores[0]===scores[1]?'draw':scores[0]>scores[1]?0:1;
  return {scores,end,moves:end===null?palette.map((_,c)=>c).filter(c=>!board.colors.includes(c)):[]};
}
export function play(board:Board,color:number):Board|null{
  if(!position(board).moves.includes(color))return null;
  const next:Board={cells:[...board.cells],owners:[...board.owners],colors:[...board.colors],turn:board.turn===0?1:0};
  const queue:number[]=[];
  for(let i=0;i<next.cells.length;i++)if(next.owners[i]===board.turn){next.cells[i]=color;queue.push(i);}
  for(let head=0;head<queue.length;head++)for(const n of neighbors(queue[head])){
    if(next.owners[n]===null&&next.cells[n]===color){next.owners[n]=board.turn;queue.push(n);}
  }
  next.colors[board.turn]=color;return next;
}
export function botMove(board:Board):number|null{
  const side=board.turn;
  const evaluate=(state:Board,depth:number):number=>{
    const p=position(state),difference=p.scores[side]-p.scores[1-side];
    if(p.end!==null)return p.end==='draw'?0:p.end===side?10000+difference:-10000+difference;
    if(!depth)return difference*100;
    const values=p.moves.map(color=>evaluate(play(state,color)!,depth-1));
    return state.turn===side?Math.max(...values):Math.min(...values);
  };
  let best:number|null=null,value=-Infinity;
  const start=position(board),choices=start.moves.map(color=>({color,next:play(board,color)!}));
  // When expansion is possible, keep making progress instead of cycling colors.
  const expanding=choices.filter(c=>position(c.next).scores[side]>start.scores[side]);
  for(const {color,next} of expanding.length?expanding:choices){
    const score=evaluate(next,2)+position(next).scores[side]/100;
    if(score>value){value=score;best=color;}
  }
  return best;
}
