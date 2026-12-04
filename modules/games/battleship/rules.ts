const randomInt=(max:number)=>{
  const values=new Uint32Array(1),limit=2**32-(2**32%max);
  do {crypto.getRandomValues(values);}while(values[0]>=limit);
  return values[0]%max;
};
export type Side='w'|'b';
export type Fleet=number[][];
export type Result='hit'|'miss'|'sunk';
export type Shot={cell:number;result:Result};
export type Board={fleets:Record<Side,Fleet>;shots:Record<Side,number[]>;turn:Side;winner:Side|null;last:(Shot&{side:Side;ship?:string})[]};
export const shipLengths=[5,4,3,3,2];
export const shipNames=['Carrier','Battleship','Cruiser','Submarine','Destroyer'];
export const other=(side:Side):Side=>side==='w'?'b':'w';
export const coordinate=(cell:number)=>'ABCDEFGHIJ'[Math.floor(cell/10)]+(cell%10+1);
export const initialBoard=():Board=>({fleets:{w:[],b:[]},shots:{w:[],b:[]},turn:'w',winner:null,last:[]});
export const nextShip=(fleet:Fleet)=>shipLengths.findIndex((_,i)=>!fleet[i]?.length);
export const fleetReady=(fleet:Fleet)=>shipLengths.every((length,i)=>fleet[i]?.length===length);
export function placeShip(fleet:Fleet,cell:number,vertical:boolean,ship=nextShip(fleet)):Fleet|null {
  if(!Number.isInteger(cell)||cell<0||cell>=100||!Number.isInteger(ship)||ship<0||ship>=5)return null;
  const length=shipLengths[ship],row=Math.floor(cell/10),col=cell%10;
  if((vertical?row:col)+length>10)return null;
  const cells=Array.from({length},(_,i)=>cell+i*(vertical?10:1));
  if(cells.some(c=>fleet.some((placed,i)=>i!==ship&&placed.includes(c))))return null;
  return Array.from({length:Math.max(fleet.length,ship+1)},(_,i)=>i===ship?cells:fleet[i]??[]);
}
export function randomFleet():Fleet {
  let fleet:Fleet=[];
  for(let i=0;i<5;i++){
    const options:Fleet[]=[];
    for(let cell=0;cell<100;cell++)for(const vertical of [false,true]){
      const next=placeShip(fleet,cell,vertical);if(next)options.push(next);
    }
    fleet=options[randomInt(options.length)];
  }
  return fleet;
}
export function shotResult(fleet:Fleet,shots:number[],cell:number):Shot&{ship?:string} {
  const index=fleet.findIndex(ship=>ship.includes(cell));
  if(index<0)return {cell,result:'miss'};
  return fleet[index].every(c=>shots.includes(c))?{cell,result:'sunk',ship:shipNames[index]}:{cell,result:'hit'};
}
export function fire(board:Board,cell:number):Board|null {
  if(board.winner||!Number.isInteger(cell)||cell<0||cell>=100||board.shots[board.turn].includes(cell)||Object.values(board.fleets).some(f=>!fleetReady(f)))return null;
  const side=board.turn,target=other(side),shots={...board.shots,[side]:[...board.shots[side],cell]};
  const result=shotResult(board.fleets[target],shots[side],cell);
  const winner=board.fleets[target].flat().every(c=>shots[side].includes(c))?side:null;
  return {...board,shots,turn:other(side),winner,last:[{...result,side}]};
}
// Only public shot results enter the bot's targeting decision, never the fleet.
export function botShot(shots:Shot[]):number|null {
  const used=new Set(shots.map(s=>s.cell)),targets=new Set<number>();
  for(const shot of shots.filter(s=>s.result==='hit')){
    const row=Math.floor(shot.cell/10),col=shot.cell%10;
    for(const [dr,dc] of [[-1,0],[1,0],[0,-1],[0,1]]){
      const r=row+dr,c=col+dc,cell=r*10+c;
      if(r>=0&&r<10&&c>=0&&c<10&&!used.has(cell))targets.add(cell);
    }
  }
  const remaining=Array.from({length:100},(_,i)=>i).filter(i=>!used.has(i));
  const options=targets.size?[...targets]:remaining;
  return options.length?options[randomInt(options.length)]:null;
}
