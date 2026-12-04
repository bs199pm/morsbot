export type Mark = 'X' | 'O' | '';
export type Result = 'X' | 'O' | 'draw' | null;

const rows = 6, columns = 7;
const order = [3,2,4,1,5,0,6];
const windows: number[][] = [];
for (let row=0;row<rows;row++) for (let column=0;column<columns;column++) {
  for (const [dr,dc] of [[0,1],[1,0],[1,1],[1,-1]]) {
    if (row+3*dr >= rows || column+3*dc < 0 || column+3*dc >= columns) continue;
    windows.push(Array.from({length:4},(_,i) => (row+i*dr)*columns+column+i*dc));
  }
}

export function landing(board: Mark[], column: unknown): number | null {
  if (typeof column !== 'number' || !Number.isInteger(column) || column < 0 || column >= columns) return null;
  for (let row=rows-1;row>=0;row--) if (!board[row*columns+column]) return row*columns+column;
  return null;
}

export function winningLine(board: Mark[]): number[] {
  return windows.find(line => board[line[0]] && line.every(i => board[i] === board[line[0]])) ?? [];
}

export function result(board: Mark[]): Result {
  const line = winningLine(board);
  if (line.length) return board[line[0]] as 'X' | 'O';
  return board.every(Boolean) ? 'draw' : null;
}

function evaluate(board: Mark[]): number {
  let value = 0;
  for (let row=0;row<rows;row++) value += board[row*columns+3] === 'O' ? 6 : board[row*columns+3] === 'X' ? -6 : 0;
  for (const line of windows) {
    const x = line.filter(i => board[i] === 'X').length, o = line.filter(i => board[i] === 'O').length;
    if (!x) value += [0,1,8,60,0][o];
    if (!o) value -= [0,1,8,70,0][x];
  }
  return value;
}

function search(board: Mark[], turn: 'X' | 'O', depth: number, alpha: number, beta: number): number {
  const end = result(board);
  if (end) return end === 'O' ? 100000+depth : end === 'X' ? -100000-depth : 0;
  if (!depth) return evaluate(board);
  let value = turn === 'O' ? -Infinity : Infinity;
  for (const column of order) {
    const cell = landing(board,column);
    if (cell === null) continue;
    board[cell] = turn;
    const next = search(board,turn === 'O' ? 'X' : 'O',depth-1,alpha,beta);
    board[cell] = '';
    if (turn === 'O') {value = Math.max(value,next); alpha = Math.max(alpha,value);}
    else {value = Math.min(value,next); beta = Math.min(beta,value);}
    if (alpha >= beta) break;
  }
  return value;
}

// Return the landing cell. Four-ply search keeps replies fast.
export function botMove(board: Mark[]): number | null {
  if (result(board)) return null;
  const copy = [...board];
  let best: number | null = null, value = -Infinity;
  for (const column of order) {
    const cell = landing(copy,column);
    if (cell === null) continue;
    copy[cell] = 'O';
    const score = search(copy,'X',3,-Infinity,Infinity);
    copy[cell] = '';
    if (score > value) {best = cell; value = score;}
  }
  return best;
}
