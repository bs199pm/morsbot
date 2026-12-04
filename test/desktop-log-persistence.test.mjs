import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Controller} from '../desktop/controller.mjs';
import {LogStore} from '../desktop/log-store.mjs';
import {createLogRecord} from '@pulchra/standard-library/logging';

test('retention removes entries older than seven days and preserves the exact cutoff',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'morsbot-log-retention-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  let now=Math.floor(Date.now()/1000);
  const store=new LogStore(directory,()=>now);store.load();
  const cutoff=now-7*86400;
  for(const [text,timestamp] of [['expired',cutoff-1],['boundary',cutoff],['recent',now]])store.append(createLogRecord(text,{timestamp}));
  store.prune();
  assert.deepEqual(store.page().logs.map(r=>r.text),['boundary','recent']);
  assert.doesNotMatch(await readFile(store.file,'utf8'),/expired/);
  now+=1;store.prune();assert.deepEqual(store.page().logs.map(r=>r.text),['recent']);
});

test('logs survive restart, older entries remain on disk, and reset clears them',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'morsbot-persistent-logs-'));
  const runtime=fileURLToPath(new URL('../',import.meta.url));
  const first=new Controller({directory,runtime});
  t.after(async()=>{await first.stop();await rm(directory,{recursive:true,force:true});});
  await first.init();
  for(let i=0;i<310;i++) first.log(`Saved entry ${i} 🌼`,{level:i===0?'error':'info',fields:{password:'private-value'}});
  await first.history.flush();
  // Restart without stop/flush: logging must already have reached disk.
  const reopened=new Controller({directory,runtime});await reopened.init();
  assert.equal(reopened.state().logs.length,250);
  assert.equal(reopened.state().logs.at(-1).text,'Saved entry 309 🌼');
  const older=reopened.logPage(reopened.state().logBefore);
  assert.equal(older.logs.length,60);assert.equal(older.logs[0].text,'Saved entry 0 🌼');
  assert.equal(older.before,0);
  const stored=await readFile(path.join(directory,'logs/activity.jsonl'),'utf8');
  assert.equal(stored.trim().split('\n').length,310);assert.doesNotMatch(stored,/private-value/);
  assert.equal(reopened.state().metrics.total,310,'Loading logs must not count metrics twice.');
  await reopened.reset('RESET');
  const cleared=new Controller({directory,runtime});await cleared.init();
  assert.deepEqual(cleared.state().logs,[]);assert.equal(cleared.logPage().logs.length,0);
});

test('disk paging crosses block boundaries and recovers an interrupted final append',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'morsbot-log-pages-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const store=new LogStore(directory);store.load();
  for(let i=0;i<620;i++)store.append(createLogRecord(`${i}: ${'🌼'.repeat(300)}`));
  await appendFile(store.file,'{"schemaVersion":1,"text":"interrupted');
  const reopened=new LogStore(directory);reopened.load();
  reopened.append(createLogRecord('After recovery'));
  const entries=[];let cursor;
  do {const page=reopened.page(cursor);entries.unshift(...page.logs);cursor=page.before;}while(cursor);
  assert.equal(entries.length,621);
  assert.match(entries[0].text,/^0: 🌼/);assert.match(entries.at(-2).text,/^619: 🌼/);
  assert.equal(entries.at(-1).text,'After recovery');
  assert.throws(()=>reopened.page(-1),/Invalid log page/);
});
