import test from 'node:test';
import assert from 'node:assert/strict';
import {CommunitySync} from '../.build/modules/community-builder/sync.js';

test('large role orders use small swaps with fresh revisions and repeat without writes',async()=>{
  const setup={categories:[],emojis:[],roles:Array.from({length:257},(_,i)=>({name:'Role '+i,permissions:'0'}))};
  const rows=setup.roles.map((role,i)=>({...role,id:(i+1).toString(16).padStart(64,'0'),kind:'custom',position:i+1,
    revision:'1',description:'',color:null,mentionable:false,display_separately:false}));
  let revision=1,swaps=0;
  const client={permission:{admin:async body=>{
    assert.ok(Buffer.byteLength(JSON.stringify(body))<8192);
    if(body.kind==='list_roles')return {kind:'roles',rows:structuredClone(rows),can_manage:true,highest_position:1000,delegable_permissions:'524288',policy_revision:String(revision)};
    assert.equal(body.kind,'reorder_roles');assert.equal(body.roles.length,2);
    assert.equal(body.expected_policy_revision,String(revision));
    const pair=body.roles.map(item=>{const row=rows.find(row=>row.id===item.id);assert.equal(item.expected_revision,row.revision);return row;});
    const positions=pair.map(row=>row.position).sort((a,b)=>a-b);
    pair.forEach((row,i)=>{row.position=positions[i];row.revision=String(BigInt(row.revision)+1n);});
    swaps++;return {kind:'saved',policy_revision:String(++revision)};
  }}};
  const sync=()=>new CommunitySync(client,setup,new URL('./setup.json',import.meta.url),Date.now()+60000,new URL('./',import.meta.url));
  await sync().run('roles');
  assert.deepEqual([...rows].sort((a,b)=>b.position-a.position).map(row=>row.name),setup.roles.map(row=>row.name));
  assert.equal(swaps,128);
  await sync().run('roles');assert.equal(swaps,128);
  for(const row of rows){row.position=row.position%257+1;row.revision=String(BigInt(row.revision)+1n);}
  revision++;
  await sync().run('roles');
  assert.deepEqual([...rows].sort((a,b)=>b.position-a.position).map(row=>row.name),setup.roles.map(row=>row.name));
  assert.equal(swaps,128+256,'a long permutation cycle uses fresh revisions when a role moves repeatedly');
});
