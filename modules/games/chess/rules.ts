import {Chess, SQUARES, type PieceSymbol, type Square} from 'chess.js';

export type Side = 'w' | 'b';
export type Board = {moves:string[]; start?:string};
export type Move = {from:number;to:number;promotion?:string};
export const initialBoard = ():Board => ({moves:[]});
export function engine(board:Board) {
  const chess=new Chess(board.start);
  for(const move of board.moves) chess.move(move);
  return chess;
}
const index=(square:string) => SQUARES.indexOf(square as Square);
export function position(board:Board) {
  const chess=engine(board);
  const end:Side|'draw'|null=chess.isCheckmate() ? (chess.turn()==='w'?'b':'w') : chess.isDraw() ? 'draw' : null;
  return {turn:chess.turn(),end,forced:null,
    cells:chess.board().flat().map(piece=>piece ? piece.color==='w'?piece.type.toUpperCase():piece.type : ''),
    moves:end ? [] : chess.moves({verbose:true}).map(move=>({from:index(move.from),to:index(move.to),...(move.promotion?{promotion:move.promotion}:{})})),
    hint:end==='draw'?'Draw':end?'Checkmate':chess.isCheck()?'Check — protect your king.':'Select a piece, then a highlighted square.',
  };
}
export function play(board:Board, move:Move):Board|null {
  if(!Number.isInteger(move.from)||!Number.isInteger(move.to)||move.from<0||move.from>=64||move.to<0||move.to>=64) return null;
  const chess=engine(board);
  if(chess.isGameOver()) return null;
  try {
    const played=chess.move({from:SQUARES[move.from],to:SQUARES[move.to],...(move.promotion?{promotion:move.promotion}:{})});
    return {...board,moves:[...board.moves,played.san]};
  } catch {return null;}
}
const values:Record<PieceSymbol,number>={p:100,n:320,b:330,r:500,q:900,k:0};
function evaluate(chess:Chess) {
  if(chess.isCheckmate()) return chess.turn()==='w'?-100000:100000;
  if(chess.isDraw()) return 0;
  return chess.board().flat().reduce((sum,piece)=>sum+(piece?(piece.color==='w'?1:-1)*values[piece.type]:0),0);
}
// Two-ply material search: take free pieces and avoid immediate losses.
export function botMove(board:Board):Move|null {
  const chess=engine(board);
  if(chess.isGameOver()) return null;
  const side=chess.turn()==='w'?1:-1;
  let best:Move|null=null, value=-Infinity;
  for(const move of chess.moves({verbose:true})) {
    const center=3.5-Math.abs(3.5-move.to.charCodeAt(0)+97);
    chess.move(move);
    let score=side*evaluate(chess);
    if(!chess.isGameOver()) {
      score=Infinity;
      for(const reply of chess.moves({verbose:true})) {
        chess.move(reply); score=Math.min(score,side*evaluate(chess)); chess.undo();
        if(score+center<value) break;
      }
    }
    chess.undo();
    // Prefer central development when material outcomes are equal.
    score+=center;
    if(score>value) {value=score; best={from:index(move.from),to:index(move.to),...(move.promotion?{promotion:move.promotion}:{})};}
  }
  return best;
}
