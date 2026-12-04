import test from 'node:test';
import assert from 'node:assert/strict';
import {createLogRecord} from '@pulchra/standard-library/logging';
import {queryLogs,logsCSV,groupLogEntries} from '../desktop/ui/log-query.mjs';

const filters=()=>({timestamp:{from:null,to:null},community:'',level:'',module:'',command:'',output:''});
const communities=[{id:'a'.repeat(64),name:'Alpha'},{id:'b'.repeat(64),name:'Zulu'}];
const entries=[
  createLogRecord('Zulu',{timestamp:200,communityId:communities[1].id,level:'error',module:'music',command:'play',fields:{error:{message:'Connection failed'}}}),
  createLogRecord('Alpha',{timestamp:100,communityId:communities[0].id,level:'info',module:'clear',command:'clear'}),
];
test('all log columns sort in both directions and filters combine inclusively',()=>{
  for(const key of ['timestamp','community','level','module','command','output']){
    assert.deepEqual(queryLogs(entries,filters(),{key,direction:1},communities),[entries[1],entries[0]],key);
    assert.deepEqual(queryLogs(entries,filters(),{key,direction:-1},communities),entries,key);
  }
  const selected={timestamp:{from:200,to:200},community:communities[1].id,level:'error',module:'MUS',command:'PLA',output:'connection FAILED'};
  assert.deepEqual(queryLogs(entries,selected,{key:'timestamp',direction:1},communities),[entries[0]]);
  assert.deepEqual(queryLogs(entries,{...selected,level:'warn'},{key:'timestamp',direction:1},communities),[]);
  const bot=createLogRecord('Bot');
  assert.deepEqual(queryLogs([...entries,bot],{...filters(),community:'bot'},{key:'timestamp',direction:1},communities),[bot]);
});
test('CSV quotes commas, quotes and newlines, retains details, and handles empty matches',()=>{
  const entry=createLogRecord('=value,"quoted"\nnext',{fields:{code:'failure'}});
  const csv=logsCSV([entry],[]);
  assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('"\'=value,""quoted""\nnext"'));
  assert.ok(csv.includes('""code"":""failure""'));
  assert.equal(logsCSV([],[]).trim().split('\r\n').length,1);
});

test('invocation grouping retains standalone entries and isolates communities',()=>{
  const first={timestamp:10,text:'requested',invocationId:'a',communityId:'one'};
  const last={...first,timestamp:12,text:'completed'};
  const other={...first,communityId:'two'};
  const standalone={timestamp:11,text:'system'};
  const groups=groupLogEntries([last,standalone,other,first,standalone]);
  assert.deepEqual(groups.map(group=>group.entries),[[first,last],[standalone],[other],[standalone]]);
  const filtered=queryLogs([first,last],{...filters(),output:'completed'},{key:'timestamp',direction:-1},[]);
  assert.deepEqual(groupLogEntries(filtered)[0].entries,[last]);
});
