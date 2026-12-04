export type Board={cells:number[];score:number};
export const directions=['up','left','down','right'] as const;
export type Direction=typeof directions[number];
export function slide(board:Board,direction:Direction):Board|null {
  const cells=[...board.cells];let score=board.score;
  for(let line=0;line<4;line++){
    const indices=Array.from({length:4},(_,i)=>direction==='left'?line*4+i:direction==='right'?line*4+3-i:direction==='up'?i*4+line:(3-i)*4+line);
    const values=indices.map(i=>board.cells[i]).filter(Boolean),merged:number[]=[];
    for(let i=0;i<values.length;i++){
      if(values[i]===values[i+1]){merged.push(values[i]*2);score+=values[i]*2;i++;}else merged.push(values[i]);
    }
    indices.forEach((index,i)=>{cells[index]=merged[i]??0;});
  }
  return cells.some((value,i)=>value!==board.cells[i])?{cells,score}:null;
}
function spawn(board:Board,random= Math.random):Board {
  const empty=board.cells.flatMap((value,i)=>value?[]:[i]);
  if(!empty.length)return board;
  const cells=[...board.cells],index=empty[Math.floor(random()*empty.length)];cells[index]=random()<0.9?2:4;
  return {...board,cells};
}
export const initialBoard=():Board=>spawn(spawn({cells:Array(16).fill(0),score:0}));
export const move=(board:Board,direction:Direction):Board|null=>{const next=slide(board,direction);return next?spawn(next):null;};
export const over=(board:Board)=>directions.every(direction=>!slide(board,direction));
