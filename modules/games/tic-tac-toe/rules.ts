export type Mark = 'X' | 'O' | '';
export type Result = 'X' | 'O' | 'draw' | null;
const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];

export function winningLine(board: Mark[]): number[] {
  return lines.find(([a,b,c]) => board[a] && board[a] === board[b] && board[a] === board[c]) ?? [];
}

export function result(board: Mark[]): Result {
  const line = winningLine(board);
  if (line.length) return board[line[0]] as 'X' | 'O';
  return board.every(Boolean) ? 'draw' : null;
}

// Morsbot plays O. Prefer the center and corners when equally good moves exist.
const order = [4,0,2,6,8,1,3,5,7];
function score(board: Mark[], turn: 'X' | 'O', depth: number): number {
  const end = result(board);
  if (end) return end === 'O' ? 10-depth : end === 'X' ? depth-10 : 0;
  const scores = order.filter(i => !board[i]).map(i => {
    const next = [...board]; next[i] = turn;
    return score(next,turn === 'O' ? 'X' : 'O',depth+1);
  });
  return turn === 'O' ? Math.max(...scores) : Math.min(...scores);
}

export function botMove(board: Mark[]): number | null {
  if (result(board)) return null;
  let best: number | null = null, value = -Infinity;
  for (const i of order) {
    if (board[i]) continue;
    const next = [...board]; next[i] = 'O';
    const candidate = score(next,'X',0);
    if (candidate > value) {best = i; value = candidate;}
  }
  return best;
}
