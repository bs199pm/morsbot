import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {newOperationId} from '@pulchra/standard-library';
import {slashCommands} from '@pulchra/standard-library/commands';
import {runClient} from '../../node_modules/@pulchra/standard-library/src/event.mjs';
import {MorsbotModule} from '../../.build/modules/morsbot.js';
import {createFixture} from './fixture.mjs';

test('traced ping replicates its initial response, display receipt and final edit', {timeout:180000}, async t => {
  const {owner, bot, channelId} = await createFixture(t, {includeUser:false, accountOwner:true});
  const stop = new AbortController(), ready = Promise.withResolvers();
  const commands = slashCommands(new MorsbotModule()).filter(command => command.name === 'morsbot ping');
  const running = runClient(bot.client, {commands, onReady:ready.resolve}, {signal:stop.signal, log:()=>{}});
  running.catch(ready.reject);
  t.after(async()=>{stop.abort(); await running.catch(error=>{if(error.name!=='AbortError')throw error;});});
  async function until(read, accepts) {
    const deadline = Date.now()+30000;
    for (;;) {const value=await read(); if(accepts(value))return value; assert.ok(Date.now()<deadline,'Ping phase timed out'); await delay(100);}
  }
  await ready.promise;
  const catalog=await until(()=>owner.client.command.request({kind:'catalog',channel_id:channelId}),
    value=>value.rows.some(row=>row.actor===bot.client.authorId));
  const registration=catalog.rows.find(row=>row.actor===bot.client.authorId);
  const id=newOperationId();
  await owner.client.command.request({kind:'write',operation_id:id,channel_id:channelId,action:{kind:'invoke',bot:bot.client.authorId,
    catalog_revision:registration.id,name:'morsbot ping',arguments:{},expires_at_ms:Date.now()+60000}});
  const read=()=>owner.client.command.request({kind:'status',invocation_id:id});
  const initial=await until(read,value=>value.state==='completed');
  assert.ok(initial.ephemeral_reply.action.ephemeral);
  await owner.client.command.request({kind:'write',operation_id:newOperationId(),channel_id:channelId,
    action:{kind:'displayed',bot:bot.client.authorId,invocation:id,response_id:initial.response_id,elapsed_ms:10000}});
  const final=await until(read,value=>value.ephemeral_reply?.action.body.includes('Total request'));
  assert.equal(final.response_id,initial.response_id);
  assert.match(final.ephemeral_reply.action.body,/Initial reply write: [\d.]+ ms/);
  const local=await owner.client.command.request({kind:'trace_stats',from_ms:Date.now()-60000});
  assert.equal(local.kind,'trace_stats');
  assert.ok(local.rows.some(row=>row.stage==='host.command.invoke' && row.calls>=1));
  t.diagnostic(`Invocation ${id}; response ${final.response_id}; initial reply and final edit reached the other peer.`);
});
