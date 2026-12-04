export type Mark = 'X' | 'O' | '';
export type Turn = Exclude<Mark,''>;
export type Board = {edges:Mark[]; boxes:Mark[]; turn:Turn};
export const boxEdges = Array.from({length:9},(_,box) => {
  const row = Math.floor(box/3), column = box%3;
  return [row*3+column,(row+1)*3+column,12+row*4+column,13+row*4+column];
});

export function initialBoard(): Board {
  return {edges:Array<Mark>(24).fill(''),boxes:Array<Mark>(9).fill(''),turn:'X'};
}

export function score(board: Board, mark: Turn): number {
  return board.boxes.filter(owner => owner === mark).length;
}

export function result(board: Board): Turn | 'draw' | null {
  if (board.boxes.some(owner => !owner)) return null;
  const difference = score(board,'X')-score(board,'O');
  return difference > 0 ? 'X' : difference < 0 ? 'O' : 'draw';
}

export function play(board: Board, edge: unknown): Board | null {
  if (typeof edge !== 'number' || !Number.isInteger(edge) || edge < 0 || edge >= 24 || board.edges[edge] || result(board)) return null;
  const edges = [...board.edges], boxes = [...board.boxes];
  edges[edge] = board.turn;
  let captured = 0;
  boxEdges.forEach((boundary,index) => {
    if (!boxes[index] && boundary.every(side => edges[side])) {boxes[index] = board.turn; captured++;}
  });
  return {edges,boxes,turn:captured ? board.turn : board.turn === 'X' ? 'O' : 'X'};
}

// Take available boxes; otherwise prefer edges that do not give away a box.
export function botMove(board: Board): number | null {
  if (result(board)) return null;
  let best:number | null = null, value = -Infinity;
  for (let edge=0;edge<24;edge++) {
    const next = play(board,edge);
    if (!next) continue;
    const captured = score(next,board.turn)-score(board,board.turn);
    const risks = boxEdges.filter((boundary,index) => !next.boxes[index] && boundary.filter(side => next.edges[side]).length === 3).length;
    const candidate = captured*100-risks;
    if (candidate > value) {best = edge; value = candidate;}
  }
  return best;
}
