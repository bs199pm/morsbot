export const communityName=(line,communities)=>communities.find(c=>c.id===line.communityId)?.name || (line.communityId?'Community':'-');
export const logOutput=line=>line.fields?.error?.message && !line.text.includes(line.fields.error.message)
  ? `${line.text}: ${line.fields.error.message}` : line.text;
export function queryLogs(logs,filters,sort,communities) {
  const visible=Array.from(logs).filter(line=>(!filters.level || line.level===filters.level)
    && (!filters.community || (line.communityId || 'bot')===filters.community)
    && (filters.timestamp.from===null || line.timestamp>=filters.timestamp.from)
    && (filters.timestamp.to===null || line.timestamp<=filters.timestamp.to)
    && ['module','command'].every(key=>!filters[key] || (line[key] || '').toLocaleLowerCase().includes(filters[key].toLocaleLowerCase()))
    && (!filters.output || logOutput(line).toLocaleLowerCase().includes(filters.output.toLocaleLowerCase())));
  const value=line=>sort.key==='timestamp'?line.timestamp:sort.key==='community'?communityName(line,communities)
    :sort.key==='level'?({info:0,warn:1,error:2}[line.level] ?? 0):['module','command'].includes(sort.key)?line[sort.key] || '':logOutput(line);
  return visible.sort((a,b)=>{
    const left=value(a),right=value(b);
    return (typeof left==='number'?left-right:left.localeCompare(right,undefined,{sensitivity:'base'}))*sort.direction || a.timestamp-b.timestamp;
  });
}
export function logsCSV(logs,communities) {
  const cell=value=>`"${String(value).replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""')}"`;
  const rows=[['Timestamp (UTC)','Community','Level','Module','Command','Output','Morsbot version','Calling user ID','Requested at (UTC)','Details']];
  for(const line of logs)rows.push([new Date(line.timestamp*1000).toISOString(),communityName(line,communities),line.level,
    line.module || '',line.command?'/'+line.command:'',logOutput(line),line.morsbotVersion || '',line.userId || '',
    line.requestedAt==null?'':new Date(line.requestedAt).toISOString(),JSON.stringify(line)]);
  return '\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}

// Input is already filtered and sorted; retain group order, but show each
// invocation's earliest available entry first, regardless of table sort.
export function groupLogEntries(logs) {
  const groups=[], byInvocation=new Map();
  for(const line of logs) {
    const key=line.invocationId ? JSON.stringify([line.communityId ?? null,line.invocationId]) : null;
    let group=key===null ? null : byInvocation.get(key);
    if(!group) {
      group={key,entries:[]}; groups.push(group);
      if(key!==null) byInvocation.set(key,group);
    }
    group.entries.push(line);
  }
  for(const group of groups) group.entries.sort((a,b)=>a.timestamp-b.timestamp);
  return groups;
}
