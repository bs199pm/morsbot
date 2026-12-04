export type Board={given:number[];cells:number[]};
const box=(cell:number)=>Math.floor(cell/27)*3+Math.floor(cell%9/3);
const peers=(a:number,b:number)=>Math.floor(a/9)===Math.floor(b/9)||a%9===b%9||box(a)===box(b);
export function conflicts(cells:number[]):number[]{
  return cells.flatMap((value,i)=>value&&cells.some((other,j)=>j!==i&&other===value&&peers(i,j))?[i]:[]);
}
export function countSolutions(input:number[],limit=2):number {
  const cells=[...input],rows=Array(9).fill(0),cols=Array(9).fill(0),boxes=Array(9).fill(0);
  for(let i=0;i<81;i++)if(cells[i]){
    const bit=1<<cells[i],r=Math.floor(i/9),c=i%9,b=box(i);
    if((rows[r]|cols[c]|boxes[b])&bit)return 0;
    rows[r]|=bit;cols[c]|=bit;boxes[b]|=bit;
  }
  let count=0;
  const search=()=>{
    if(count>=limit)return;
    let cell=-1,mask=0,best=10;
    for(let i=0;i<81;i++)if(!cells[i]){
      const available=1022&~(rows[Math.floor(i/9)]|cols[i%9]|boxes[box(i)]);
      if(!available)return;
      let n=0;for(let m=available;m;m&=m-1)n++;
      if(n<best){cell=i;mask=available;best=n;if(n===1)break;}
    }
    if(cell<0){count++;return;}
    const r=Math.floor(cell/9),c=cell%9,b=box(cell);
    for(let value=1;value<=9;value++)if(mask&(1<<value)){
      const bit=1<<value;cells[cell]=value;rows[r]|=bit;cols[c]|=bit;boxes[b]|=bit;
      search();cells[cell]=0;rows[r]&=~bit;cols[c]&=~bit;boxes[b]&=~bit;
      if(count>=limit)return;
    }
  };
  search();return count;
}
const shuffle=(values:number[])=>{
  const result=[...values];for(let i=result.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[result[i],result[j]]=[result[j],result[i]];}return result;
};
export function initialBoard():Board {
  const order=()=>shuffle([0,1,2]).flatMap(group=>shuffle([0,1,2]).map(n=>group*3+n));
  const rows=order(),cols=order(),digits=shuffle([1,2,3,4,5,6,7,8,9]);
  const given=rows.flatMap(r=>cols.map(c=>digits[(r*3+Math.floor(r/3)+c)%9]));
  let clues=81;
  for(const index of shuffle(Array.from({length:81},(_,i)=>i))){
    const value=given[index];given[index]=0;
    if(countSolutions(given)!==1)given[index]=value;
    else if(--clues===40)break;
  }
  return {given,cells:[...given]};
}
export function enter(board:Board,cell:number,value:number):Board|null {
  if(!Number.isInteger(cell)||cell<0||cell>=81||board.given[cell]||!Number.isInteger(value)||value<0||value>9||board.cells[cell]===value)return null;
  const cells=[...board.cells];cells[cell]=value;return {...board,cells};
}
export const complete=(board:Board)=>board.cells.every(Boolean)&&conflicts(board.cells).length===0;
