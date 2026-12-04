import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createFixture} from './fixture.mjs';

test('an idle connected bot does not repeatedly invalidate realtime', {timeout:180000}, async t => {
  const {owner, bot} = await createFixture(t, {includeUser:false,accountOwner:true});
  await bot.client.community.updatePresence({presence:'online'});
  const stop = new AbortController();
  // This is the desktop bridge's notification/read path, not the SDK's
  // separately sampled community realtime stream.
  const stream = owner.native.changes({signal:AbortSignal.any([t.signal,stop.signal])});
  let count=0, previous;
  const consume=(async()=>{
    try {for await(const event of stream) {
      if(!(event.topics&32)) continue;
      count++;
      const profiles=await owner.client.community.realtimeSnapshot();
      const current=profiles.map(row=>({id:row.identity_id,presence:row.presence,sync:row.sync_status}));
      if(previous) t.diagnostic(JSON.stringify({snapshot:count,changed:current.filter((row,index)=>JSON.stringify(row)!==JSON.stringify(previous[index]))}));
      previous=current;
    }} catch(error) {if(!stop.signal.aborted && !t.signal.aborted) throw error;}
  })();
  t.after(async()=>{stop.abort();await consume;});
  await delay(15000,undefined,{signal:t.signal});
  assert.ok(previous?.some(row=>row.id===bot.client.authorId && row.presence==='online'));
  const before=count;
  await delay(35000,undefined,{signal:t.signal});
  assert.equal(count,before,'Idle connected bot must not cause realtime snapshots');
  await bot.client.community.updatePresence({presence:'busy'});
  const deadline=Date.now()+10000;
  while(!previous.some(row=>row.id===bot.client.authorId && row.presence==='busy')) {
    assert.ok(Date.now()<deadline,'A real bot presence change must refresh the desktop');
    await delay(100,undefined,{signal:t.signal});
  }
  stop.abort();await consume;
});
