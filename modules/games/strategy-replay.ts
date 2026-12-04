import type {Replay} from './replay.js';
export type PieceMove={from:number;to:number;before:string[];after:string[]};
export function pieceReplay(moves:PieceMove[],symbols:Record<string,string>):Replay{
  if(!moves.length)return [];
  const replay:Replay=[],paths:{cells:number[];start:number;end:number}[]=[];
  for(const [step,move] of moves.entries()){
    const path=paths.find(p=>p.end===step-1&&p.cells.at(-1)===move.from);
    if(path){path.cells.push(move.to);path.end=step;}else paths.push({cells:[move.from,move.to],start:step,end:step});
    const rookFrom=move.before[move.from]?.toLowerCase()==='k'&&Math.abs(move.to-move.from)===2
      ?move.from+(move.to>move.from?3:-4):null;
    if(rookFrom!==null&&move.before[rookFrom]?.toLowerCase()==='r')paths.push({cells:[rookFrom,move.from+(move.to>move.from?1:-1)],start:step,end:step});
    for(const [cell,piece] of move.before.entries()){
      if(!piece||cell===move.from||cell===rookFrom||cell!==move.to&&move.after[cell])continue;
      replay.push({selector:`#square-${cell}::before`,delay:100+step*650+300,duration:350,
        from:{opacity:'1'},to:{opacity:'0'},styles:{content:JSON.stringify(symbols[piece]??''),opacity:'0',position:'absolute',inset:'0px',display:'flex',
          'align-items':'center','justify-content':'center','font-size':'26px','line-height':'28px','font-family':'"Segoe UI Symbol", sans-serif',
          color:piece===piece.toUpperCase()?'#f7a798':'#c4b5fd','pointer-events':'none'}});
    }
  }
  // Individual percentages are bounded to one cell by the embed grammar.
  // Compose steps so seven-square moves still scale with the actual cell width.
  const shift=(x:number,y:number)=>{
    const steps=Array.from({length:Math.max(Math.abs(x),Math.abs(y))},(_,i)=>`translate(${i<Math.abs(x)?Math.sign(x)*100:0}%, ${i<Math.abs(y)?Math.sign(y)*100:0}%)`);
    return [...steps,`translate(${x*4}px, ${y*4}px)`].join(' ');
  };
  for(const path of paths){
    const to=path.cells.at(-1)!;
    const frames=path.cells.map((cell,i)=>({offset:Math.round(i/(path.cells.length-1)*100),styles:{transform:shift(cell%8-to%8,Math.floor(cell/8)-Math.floor(to/8))}}));
    replay.push({selector:`#square-${to}::after`,from:frames[0].styles,to:frames.at(-1)!.styles,frames,
      delay:100+path.start*650,duration:(path.end-path.start+1)*650,styles:{'z-index':'3'}});
  }
  return replay;
}
