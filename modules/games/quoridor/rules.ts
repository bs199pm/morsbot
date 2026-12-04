export type Side=0|1;
export type Orientation='h'|'v';
export type Wall={row:number;col:number;orientation:Orientation;owner?:Side};
export type Board={pawns:[number,number];remaining:[number,number];walls:Wall[];turn:Side};
export type Move={kind:'move';cell:number}|{kind:'wall';wall:Wall};
export const initialBoard=():Board=>({pawns:[76,4],remaining:[10,10],walls:[],turn:0});
const row=(cell:number)=>Math.floor(cell/9),col=(cell:number)=>cell%9;
const validCell=(cell:number)=>Number.isInteger(cell)&&cell>=0&&cell<81;
export const goal=(cell:number,side:Side)=>row(cell)===(side===0?0:8);
export const winner=(board:Board):Side|null=>goal(board.pawns[0],0)?0:goal(board.pawns[1],1)?1:null;

function edges(board:Board):Set<number>{
  const blocked=new Set<number>();
  const add=(a:number,b:number)=>blocked.add(Math.min(a,b)*81+Math.max(a,b));
  for(const wall of board.walls){
    const a=wall.row*9+wall.col;
    if(wall.orientation==='h'){add(a,a+9);add(a+1,a+10);}
    else{add(a,a+1);add(a+9,a+10);}
  }
  return blocked;
}
function adjacent(cell:number):number[]{
  return [row(cell)>0?cell-9:-1,row(cell)<8?cell+9:-1,col(cell)>0?cell-1:-1,col(cell)<8?cell+1:-1].filter(validCell);
}
const connected=(a:number,b:number,blocked:Set<number>)=>validCell(b)&&Math.abs(row(a)-row(b))+Math.abs(col(a)-col(b))===1&&!blocked.has(Math.min(a,b)*81+Math.max(a,b));
function steps(cell:number,opponent:number,blocked:Set<number>):number[]{
  const result=new Set<number>();
  for(const next of adjacent(cell)){
    if(!connected(cell,next,blocked))continue;
    if(next!==opponent){result.add(next);continue;}
    const behind=next+(next-cell);
    if(connected(next,behind,blocked))result.add(behind);
    else for(const diagonal of adjacent(next)){
      // Only sidestep when a straight jump is blocked by a wall or board edge.
      if((row(next)===row(cell)?row(diagonal)!==row(next):col(diagonal)!==col(next))&&connected(next,diagonal,blocked))result.add(diagonal);
    }
  }
  return [...result];
}
export function legalMoves(board:Board,side:Side=board.turn):number[]{
  return winner(board)===null?steps(board.pawns[side],board.pawns[1-side],edges(board)):[];
}
// Wall validation ignores pawns; the permanent route must remain open.
export function distance(board:Board,side:Side,withPawn=false):number{
  const blocked=edges(board),queue=[board.pawns[side]],dist=Array(81).fill(-1);dist[queue[0]]=0;
  for(let head=0;head<queue.length;head++){
    const current=queue[head];if(goal(current,side))return dist[current];
    const next=withPawn?steps(current,board.pawns[1-side],blocked):adjacent(current).filter(n=>connected(current,n,blocked));
    for(const cell of next)if(dist[cell]===-1){dist[cell]=dist[current]+1;queue.push(cell);}
  }
  return Infinity;
}
export function canPlaceWall(board:Board,wall:Wall):boolean{
  if(winner(board)!==null||board.remaining[board.turn]<=0||!Number.isInteger(wall.row)||!Number.isInteger(wall.col)||wall.row<0||wall.row>7||wall.col<0||wall.col>7||!['h','v'].includes(wall.orientation))return false;
  for(const placed of board.walls){
    if(placed.row===wall.row&&placed.col===wall.col)return false;
    if(placed.orientation===wall.orientation&&(wall.orientation==='h'
      ?placed.row===wall.row&&Math.abs(placed.col-wall.col)<2
      :placed.col===wall.col&&Math.abs(placed.row-wall.row)<2))return false;
  }
  const next={...board,walls:[...board.walls,wall]};
  return Number.isFinite(distance(next,0))&&Number.isFinite(distance(next,1));
}
export function legalWalls(board:Board,orientation?:Orientation):Wall[]{
  const result:Wall[]=[];
  for(const direction of (orientation?[orientation]:['h','v'] as const))for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const wall={row:r,col:c,orientation:direction};if(canPlaceWall(board,wall))result.push(wall);
  }
  return result;
}
export function play(board:Board,move:Move):Board|null{
  if(winner(board)!==null)return null;
  const next:Board={pawns:[...board.pawns],remaining:[...board.remaining],walls:[...board.walls],turn:board.turn===0?1:0};
  if(move.kind==='move'){
    if(!legalMoves(board).includes(move.cell))return null;
    next.pawns[board.turn]=move.cell;
  }else{
    if(!canPlaceWall(board,move.wall))return null;
    next.walls.push({...move.wall,owner:board.turn});next.remaining[board.turn]--;
  }
  return next;
}
export function botMove(board:Board):Move|null{
  if(winner(board)!==null)return null;
  const side=board.turn,other:Side=side===0?1:0;
  const moves:Move[]=legalMoves(board).map(cell=>({kind:'move',cell}));
  const winning=moves.find(move=>move.kind==='move'&&goal(move.cell,side));if(winning)return winning;
  moves.push(...legalWalls(board).map(wall=>({kind:'wall' as const,wall})));
  let best:Move|null=null,bestScore=-Infinity;
  const travel=(state:Board,player:Side)=>{
    const turns=distance(state,player,true);
    // A pawn may temporarily occupy the only corridor. It will move on its turn.
    return Number.isFinite(turns)?turns:distance(state,player)+2;
  };
  for(const move of moves){
    const next=play(board,move)!;
    const score=travel(next,other)-travel(next,side)-(move.kind==='wall'?0.35:0)
      -(legalMoves(next).some(cell=>goal(cell,other))?1000:0);
    if(score>bestScore){bestScore=score;best=move;}
  }
  return best;
}
