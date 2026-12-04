import {mkdirSync,openSync,closeSync,readSync,fstatSync,appendFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import path from 'node:path';
import {isLogRecord} from '@pulchra/standard-library/logging';

const pageSize=250, blockSize=64*1024;
export class LogStore {
  constructor(directory,clock=()=>Math.floor(Date.now()/1000)) {this.file=path.join(directory,'logs/activity.jsonl');this.clock=clock;this.loaded=false;this.offsets=[];this.size=0;this.revision=0;}
  load() {
    mkdirSync(path.dirname(this.file),{recursive:true});
    const fd=openSync(this.file,'a+',0o600);
    try {
      const size=fstatSync(fd).size, last=Buffer.alloc(1);
      // Separate a torn final record from subsequent appends after a crash.
      if(size && readSync(fd,last,0,1,size-1) && last[0]!==10) appendFileSync(fd,'\n');
      this.size=fstatSync(fd).size;
    } finally {closeSync(fd);}
    this.prune();
    const page=this.page();this.offsets=page.offsets;this.loaded=true;return page.logs;
  }
  *records() {
    if(!this.size)return;
    const fd=openSync(this.file,'r'),chunk=Buffer.alloc(blockSize);let pending=Buffer.alloc(0),position=0;
    try {
      while(position<this.size){
        const count=readSync(fd,chunk,0,Math.min(blockSize,this.size-position),position);
        if(!count)throw new Error('Log file changed while reading.');position+=count;
        const data=Buffer.concat([pending,chunk.subarray(0,count)]);let start=0,end;
        while((end=data.indexOf(10,start))>=0){
          let entry;try {entry=JSON.parse(data.subarray(start,end).toString('utf8'));}catch {}
          if(isLogRecord(entry))yield entry;
          start=end+1;
        }
        pending=Buffer.from(data.subarray(start));
      }
    } finally {closeSync(fd);}
  }
  prune() {
    const cutoff=this.clock()-7*86400;
    // Avoid rewriting active files when nothing has expired.
    let expired=false;for(const entry of this.records())if(entry.timestamp<cutoff){expired=true;break;}
    if(!expired)return false;
    const temporary=this.file+'.retention.tmp';
    const fd=openSync(temporary,'w',0o600);let size=0;
    try {
      for(const entry of this.records())if(entry.timestamp>=cutoff){const line=JSON.stringify(entry)+'\n';appendFileSync(fd,line);size+=Buffer.byteLength(line);}
    } catch(error) {closeSync(fd);unlinkSync(temporary);throw error;}
    closeSync(fd);renameSync(temporary,this.file);this.size=size;this.revision++;
    this.offsets=this.page().offsets;return true;
  }
  append(entry) {
    if(!this.loaded)return;
    const line=JSON.stringify(entry)+'\n';
    // Persist before publishing to the renderer; no shutdown-only write buffer.
    appendFileSync(this.file,line,{mode:0o600});
    this.offsets.push(this.size);this.offsets=this.offsets.slice(-pageSize);
    this.size+=Buffer.byteLength(line);
  }
  get before() {return this.offsets[0] ?? 0;}
  page(before=this.size) {
    if(!Number.isSafeInteger(before)||before<0||before>this.size)throw new Error('Invalid log page.');
    if(!before)return {logs:[],offsets:[],before:0};
    const fd=openSync(this.file,'r');
    let start=before, data=Buffer.alloc(0), breaks=0;
    try {
      while(start>0 && breaks<=pageSize){
        const length=Math.min(blockSize,start),chunk=Buffer.alloc(length);start-=length;
        const count=readSync(fd,chunk,0,length,start);
        if(count!==length)throw new Error('Log file changed while reading.');
        for(const byte of chunk)if(byte===10)breaks++;
        data=Buffer.concat([chunk,data]);
      }
    } finally {closeSync(fd);}
    const rows=[];let end=data.length;
    if(data[end-1]===10)end--;
    while(end>0 && rows.length<pageSize){
      const separator=data.lastIndexOf(10,end-1),from=separator+1;
      if(separator<0 && start>0)break;
      try {const entry=JSON.parse(data.subarray(from,end).toString('utf8'));if(isLogRecord(entry))rows.push({entry,offset:start+from});}catch {}
      end=separator;
    }
    rows.reverse();
    return {logs:rows.map(r=>r.entry),offsets:rows.map(r=>r.offset),before:rows[0]?.offset ?? 0};
  }
  clear() {writeFileSync(this.file,'',{mode:0o600});this.offsets=[];this.size=0;this.revision++;}
}
