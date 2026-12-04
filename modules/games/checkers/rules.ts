export type Side='w'|'b';
export type Move={from:number;to:number};
export type Board={cells:string[];turn:Side;forced:number|null;quiet:number;seen:string[]};
const owner=(piece:string):Side|null => !piece?null:piece===piece.toUpperCase()?'w':'b';
const key=(board:Board)=>board.cells.map(p=>p||'.').join('')+board.turn;
export function initialBoard():Board {
  const board:Board={cells:Array.from({length:64},(_,i)=>(Math.floor(i/8)+i%8)%2===0?'':i<24?'m':i>=40?'M':''),turn:'w',forced:null,quiet:0,seen:[]};
  board.seen=[key(board)]; return board;
}
function candidates(board:Board,from:number,jumps:boolean):Move[] {
  const piece=board.cells[from];
  if(owner(piece)!==board.turn) return [];
  const dirs=piece.toLowerCase()==='k'?[-1,1]:[board.turn==='w'?-1:1], moves:Move[]=[];
  const row=Math.floor(from/8),col=from%8;
  for(const dr of dirs) for(const dc of [-1,1]) {
    const distance=jumps?2:1,r=row+dr*distance,c=col+dc*distance;
    if(r<0||r>7||c<0||c>7||board.cells[r*8+c]) continue;
    if(jumps && (!board.cells[(row+dr)*8+col+dc]||owner(board.cells[(row+dr)*8+col+dc])===board.turn)) continue;
    moves.push({from,to:r*8+c});
  }
  return moves;
}
function legal(board:Board):Move[] {
  const pieces=board.forced===null?board.cells.map((_,i)=>i):[board.forced];
  const jumps=pieces.flatMap(i=>candidates(board,i,true));
  return jumps.length||board.forced!==null?jumps:pieces.flatMap(i=>candidates(board,i,false));
}
export function position(board:Board) {
  const moves=legal(board);
  const end:Side|'draw'|null=!moves.length?(board.turn==='w'?'b':'w'):board.quiet>=80||board.seen.filter(k=>k===key(board)).length>=3?'draw':null;
  return {turn:board.turn,end,forced:board.forced,cells:board.cells,moves:end?[]:moves,
    hint:end==='draw'?'Draw':end?'No legal moves remaining.':board.forced!==null?'Continue jumping with the selected piece.':moves.some(m=>Math.abs(m.to-m.from)>9)?'Capture required — select a piece to jump.':'Select a piece, then a highlighted square.'};
}
export function play(board:Board,move:Move):Board|null {
  if(!position(board).moves.some(m=>m.from===move.from&&m.to===move.to)) return null;
  const cells=[...board.cells],piece=cells[move.from],jump=Math.abs(Math.floor(move.to/8)-Math.floor(move.from/8))===2;
  cells[move.from]=''; cells[move.to]=piece;
  if(jump) cells[(move.from+move.to)/2]='';
  const crowned=piece.toLowerCase()==='m'&&(move.to<8||move.to>=56);
  if(crowned) cells[move.to]=board.turn==='w'?'K':'k';
  const next:Board={cells,turn:board.turn,forced:null,quiet:jump||piece.toLowerCase()==='m'?0:board.quiet+1,seen:[...board.seen]};
  if(jump&&!crowned&&candidates(next,move.to,true).length) next.forced=move.to;
  else {next.turn=board.turn==='w'?'b':'w';next.seen.push(key(next));}
  return next;
}
export function botMove(board:Board):Move|null {
  const side=board.turn;
  const evaluate=(state:Board,depth:number):number=>{
    const p=position(state);
    if(p.end) return p.end==='draw'?0:p.end===side?10000:-10000;
    if(depth===0) return state.cells.reduce((score,piece)=>score+(!piece?0:(owner(piece)===side?1:-1)*(piece.toLowerCase()==='k'?175:100)),0);
    const scores=p.moves.map(move=>evaluate(play(state,move)!,depth-1));
    return state.turn===side?Math.max(...scores):Math.min(...scores);
  };
  let best:Move|null=null,score=-Infinity;
  for(const move of position(board).moves) {
    const value=evaluate(play(board,move)!,2);
    if(value>score) {score=value;best=move;}
  }
  return best;
}
