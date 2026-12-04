import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {parseSetup} from '../.build/modules/community-builder/config.js';
import {communityFixture} from './helpers/community-fixture.mjs';
import {CommunitySync} from '../.build/modules/community-builder/sync.js';
import {progressBits} from '../.build/modules/community-builder/live-progress.js';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createClient} from '@pulchra/standard-library';
import morsbot from '../bot.mjs';

test('bot admission requests the permissions required for community moderation definitions', () => {
  assert.ok(morsbot.requestedPermissions.includes('manageOffences'));
  assert.ok(morsbot.requestedPermissions.includes('managePunishmentDefaults'));
});

function catalog() {
  const rows=[], writes=[], receipts=new Map(); let revision=0n;
  return {rows,writes, async call(op) {
    if(op.kind==='list') {
      const selected=rows.filter(row=>row.details.kind===op.definition_kind), start=Number(op.cursor??0);
      return {kind:'page',definition_kind:op.definition_kind,rows:structuredClone(selected.slice(start,start+1)),
        next_cursor:start+1<selected.length?String(start+1):null,catalog_revision:String(revision),policy_revision:'3'};
    }
    assert.equal(op.kind,'save','Only definition saves are permitted');
    if(receipts.has(op.operation_id)) {
      assert.deepEqual(op,receipts.get(op.operation_id).op);return {...receipts.get(op.operation_id).reply,exact_replay:true};
    }
    assert.equal(op.expected_catalog_revision,String(revision)); assert.equal(op.expected_policy_revision,'3');
    const old=rows.find(row=>row.id===op.value.id);
    assert.equal(op.expected_version,old?.version??null);
    assert.equal(op.value.version,String(BigInt(old?.version??0)+1n));
    const ref=op.value.details.default;
    if(ref)assert.ok(rows.some(row=>row.id===ref.id&&row.version===ref.version&&row.enabled)
      ||JSON.stringify(old?.details.default)===JSON.stringify(ref),'New links require an enabled preset');
    if(old)rows.splice(rows.indexOf(old),1);
    rows.push(structuredClone(op.value));writes.push(structuredClone(op));
    const reply={kind:'saved',operation_id:op.operation_id,catalog_revision:String(++revision),version:op.value.version,exact_replay:false};
    receipts.set(op.operation_id,{op:structuredClone(op),reply});return reply;
  }};
}
const runner=(f,config)=>new CommunitySync(f.client,parseSetup(config),f.file,Date.now()+60000,new URL('uploads/',f.file));

const moderation = () => ({
  reportTypes:[{name:'Spam', description:'Unwanted repeated messages', enabled:true, targets:['post','attachment'], defaultPunishment:'Timeout'}],
  defaultPunishments:[{name:'Timeout', description:'Example preset', enabled:true,
    action:{kind:'restriction', deniedPermissions:['sendMessages'], durationSeconds:600, channel:null},
    publicReason:'Please stop spamming.', privateGuidance:'Review context before choosing an action.'}],
});

test('moderation configuration preserves readable names and accepts all native action shapes', () => {
  const config=moderation();
  assert.deepEqual(parseSetup({moderation:config}).moderation,config);
  for (const action of [{kind:'warning'}, {kind:'hideContent'}, {kind:'requestSuspension'}, {kind:'requestRemoval'},
    {kind:'channelBan',channel:'Chat',durationSeconds:null}, {kind:'restriction',deniedPermissions:['sendMessages'],channel:'Chat'}]) {
    const config=moderation(); config.defaultPunishments[0].action=action;
    assert.deepEqual(parseSetup({moderation:config}).moderation,config);
  }
  assert.deepEqual(parseSetup({moderation:{}}).moderation,{reportTypes:[],defaultPunishments:[]});
  assert.equal(parseSetup({}).moderation,undefined);
});

test('moderation rejects misspelled references, permissions, targets and invalid action fields', () => {
  for (const change of [
    value=>value.reportTypes[0].defaultPunishment='Missing preset',
    value=>value.reportTypes[0].targets=['message'],
    value=>value.reportTypes[0].targets=['post','post'],
    value=>value.reportTypes.push({...value.reportTypes[0]}),
    value=>value.defaultPunishments.push({...value.defaultPunishments[0]}),
    value=>value.defaultPunishments[0].action.deniedPermissions=['sendMessage'],
    value=>value.defaultPunishments[0].action.deniedPermissions='2',
    value=>value.defaultPunishments[0].action.durationSeconds=1,
    value=>value.defaultPunishments[0].action.durationSeconds=600.5,
    value=>value.defaultPunishments[0].action.durationSeconds=31536001,
    value=>value.defaultPunishments[0].action={kind:'channelBan',channel:null},
    value=>value.defaultPunishments[0].action={kind:'warning',durationSeconds:600},
    value=>value.reportTypes[0].enabled='false',
    value=>value.automaticPunishments=true,
  ]) {
    const config=moderation(); change(config);
    assert.throws(()=>parseSetup({moderation:config}));
  }
});

test('/community Sync all publishes presets and linked report types through the native HTTP API', async t => {
  const config={moderation:moderation()}, f=await communityFixture(config); t.after(f.close);
  const state=catalog();
  const server=createServer(async(req,res)=>{
    try {
      assert.match(req.url,/\/native\/moderation$/); assert.match(req.headers.authorization,/^Bearer /);
      let body='';for await(const chunk of req)body+=chunk;
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await state.call(JSON.parse(body))));
    }catch(error){res.writeHead(500).end('{}');throw error;}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
  const id=n=>n.toString(16).padStart(64,'0');
  f.member.moderation=createClient({endpoint:`http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`,
    token:id(8),author_id:id(3),channel_id:id(11),community_access:true}).member.moderation;
  await f.module.sync(f.context({section:'all'}));
  assert.doesNotMatch(f.status(),/Stopped/);
  assert.equal(state.writes.length,2);
  const progress = f.progressStates.filter(state => state.values.sync_live).map(state =>
    progressBits.reduce((sum, bit) => sum + (state.values[`moderation_${bit}`] ? bit : 0), 0));
  assert.deepEqual([...new Set(progress)], [0, 50, 100], 'each saved preset and report type must publish progress');
  assert.deepEqual(state.rows[0].details.action,{kind:'restriction',denied:'2',channel:null,duration_seconds:'600'});
  assert.deepEqual(state.rows[1].details.default,{id:state.rows[0].id,version:'1'});
  assert.match(f.status(),/Moderation/);assert.doesNotMatch(f.status(),/does not sync report types/);
  assert.equal((await runner(f,config).assess()).moderation.percent,100);
  await runner(f,config).run('moderation');assert.equal(state.writes.length,2);
  config.moderation.defaultPunishments[0].publicReason='Updated reason';
  await runner(f,config).run('moderation');assert.equal(state.writes.length,4);
  assert.equal(state.rows.find(row=>row.details.kind==='offence').details.default.version,'2');
  assert.deepEqual(f.writes,[],'No punishments or unrelated community writes');
});

test('the real setup includes valid disabled moderation templates', async () => {
  const setup=parseSetup(JSON.parse(await readFile(new URL('../modules/community-builder/setup.json',import.meta.url),'utf8')));
  assert.ok(setup.moderation.reportTypes.length);
  assert.ok(setup.moderation.defaultPunishments.length);
  assert.ok([...setup.moderation.reportTypes,...setup.moderation.defaultPunishments].every(entry=>entry.enabled===false));
});

test('uncertain moderation saves replay the exact persisted request after restart and config edits', async t=>{
  const config={moderation:moderation()}, f=await communityFixture(config);t.after(f.close);
  const state=catalog(), sent=[];let lose=true;
  f.member.moderation=async op=>{
    const reply=await state.call(op);
    if(op.kind==='save') {
      sent.push(structuredClone(op));
      if(lose){lose=false;throw Object.assign(new Error('Lost response'),{status:503,uncertain:true});}
    }
    return reply;
  };
  await assert.rejects(runner(f,config).run('moderation'),/Lost response/);
  assert.equal(sent.length,1);
  await runner(f,config).assess();assert.equal(sent.length,1,'Opening the card cannot replay writes');
  config.moderation.defaultPunishments[0].publicReason='Edited while offline';
  await runner(f,config).run('moderation');
  assert.deepEqual(sent[1],sent[0],'Retry must recover the original receipt before processing edits');
  assert.equal(state.writes.length,3);
  assert.equal(state.rows.find(row=>row.details.kind==='default').version,'2');
  assert.equal((await runner(f,config).assess()).moderation.percent,100);
});

test('disabled templates stay disabled and new links explain the remaining API constraint', async t=>{
  const config={moderation:moderation()};
  config.moderation.defaultPunishments[0].enabled=false;config.moderation.reportTypes[0].enabled=false;
  const f=await communityFixture(config);t.after(f.close);const state=catalog();f.member.moderation=state.call;
  await assert.rejects(runner(f,config).run('moderation'),/cannot link to disabled preset/);
  assert.equal(state.rows.length,1);assert.equal(state.rows[0].enabled,false);
  assert.equal((await runner(f,config).assess()).moderation.blocked,1);
  config.moderation.reportTypes[0].defaultPunishment=null;
  await runner(f,config).run('moderation');
  assert.ok(state.rows.every(row=>!row.enabled));assert.equal((await runner(f,config).assess()).moderation.percent,100);
  config.moderation.defaultPunishments[0].enabled=true;config.moderation.reportTypes[0].defaultPunishment='Timeout';
  await runner(f,config).run('moderation');
  const reference=structuredClone(state.rows.find(row=>row.details.kind==='offence').details.default);
  config.moderation.defaultPunishments[0].enabled=false;
  await runner(f,config).run('moderation');
  assert.deepEqual(state.rows.find(row=>row.details.kind==='offence').details.default,reference,'Existing historical links survive disabling a preset');
  assert.equal((await runner(f,config).assess()).moderation.percent,100);
});

test('all six preset actions map to native shapes; channel names resolve and pagination converges', async t=>{
  const actions=[{kind:'warning'},{kind:'hideContent'},{kind:'requestSuspension'},{kind:'requestRemoval'},
    {kind:'channelBan',channel:'Chat',durationSeconds:120},{kind:'restriction',channel:'Chat',deniedPermissions:['sendMessages']}];
  const config={moderation:{defaultPunishments:actions.map((action,i)=>({name:`Preset ${i}`,action,enabled:false})),reportTypes:[]}};
  const f=await communityFixture(config);t.after(f.close);const state=catalog();f.member.moderation=state.call;
  await runner(f,config).run('moderation');
  assert.deepEqual(state.rows.map(row=>row.details.action),[{kind:'warning'},{kind:'hide_content'},{kind:'request_suspension'},
    {kind:'request_removal'},{kind:'channel_ban',channel:f.channels[0].channel_id.slice(10),duration_seconds:'120'},
    {kind:'restriction',channel:f.channels[0].channel_id.slice(10),duration_seconds:null,denied:'2'}]);
  await runner(f,config).run('moderation');assert.equal(state.writes.length,6);
  assert.equal((await runner(f,config).assess()).moderation.percent,100);
  f.channels.push({...f.channels[0],channel_id:'channel05_'+'f'.repeat(64)});
  await assert.rejects(runner(f,config).run('moderation'),/one accessible channel/);
});

test('denied permissions and revision conflicts stop writes and allow a fresh sync', async t=>{
  const config={moderation:moderation()}, f=await communityFixture(config);t.after(f.close);
  const state=catalog();let status=403;
  f.member.moderation=async op=>{
    if(status===403 || (status===409 && op.kind==='save'))throw Object.assign(new Error('Rejected'),{status});
    return state.call(op);
  };
  const denied=(await runner(f,config).assess()).moderation;
  assert.equal(denied.blocked,2);assert.match(denied.error,/Manage offences/);
  await assert.rejects(runner(f,config).run('moderation'),/Manage punishment defaults/);
  status=409;await assert.rejects(runner(f,config).run('moderation'),error=>error.status===409);
  assert.equal(state.writes.length,0);
  status=0;await runner(f,config).run('moderation');assert.equal(state.writes.length,2);
  state.rows.push({...state.rows[0],id:'f'.repeat(64)});
  await assert.rejects(runner(f,config).run('moderation'),/Multiple moderation definitions/);
});
