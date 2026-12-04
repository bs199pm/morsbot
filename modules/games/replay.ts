type Styles=Record<string,string|undefined>;
type Rule={selector:string;styles:Styles;max_width?:number;min_width?:number;reduced_motion?:boolean};
export type Presentation={keyframes:Record<string,{offset:number;styles:Styles}[]>;rules:Rule[]};
export type Replay={selector:string;from:Styles;to:Styles;frames?:{offset:number;styles:Styles}[];delay?:number;duration?:number;styles?:Styles}[];

/** CSS owns the visuals; the desktop holds input until these finite animations finish. */
export function replayPresentation(base:Presentation,version:number,replay:Replay):Presentation{
  if(!replay.length)return base;
  const keyframes={...base.keyframes},rules=[...base.rules];
  const names=new Map<string,string>();
  for(const move of replay){
    const frames=move.frames??[{offset:0,styles:move.from},{offset:100,styles:move.to}],key=JSON.stringify(frames);
    let name=names.get(key);
    if(!name){name=`replay-${version}-${names.size}`;names.set(key,name);keyframes[name]=frames;}
    rules.push({selector:move.selector,styles:{...move.styles,animation:`${name} ${move.duration??700}ms ease-out ${move.delay??100}ms 1 both`}});
  }
  return {keyframes,rules};
}

export const reveal=(selector:string,delay=100):Replay[number]=>({selector,delay,from:{opacity:'0'},to:{opacity:'1'}});
