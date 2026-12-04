import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {newOperationId} from '@pulchra/standard-library';
import {runClient} from '../../node_modules/@pulchra/standard-library/src/event.mjs';
import {slashCommands} from '@pulchra/standard-library/commands';
import {MorsbotModule} from '../../.build/modules/morsbot.js';
import {createFixture} from './fixture.mjs';

test('ping edits one private reply through native peers after a display receipt', {timeout:90000},async t=>{
  const {owner,bot,channelId,signal}=await createFixture(t,{includeUser:false,botPermissions:'3'});
  async function until(read,accepts) {
    const deadline=Date.now()+15000;
    for (;;) {
      const value=await read();if(accepts(value))return value;
      assert.ok(Date.now()<deadline,'Ping result did not arrive');
      await delay(100,undefined,{signal});
    }
  }
  const commands=slashCommands(new MorsbotModule()).filter(command=>command.name==='morsbot ping');
  const stop=new AbortController(),ready=Promise.withResolvers();
  const running=runClient(bot.client,{commands,onReady:ready.resolve},{signal:AbortSignal.any([stop.signal,signal]),log:()=>{}});
  running.catch(ready.reject);
  try {
    await ready.promise;
    const catalog=await until(()=>owner.client.command.request({kind:'catalog',channel_id:channelId}),page=>page.rows.some(row=>row.actor===bot.client.authorId));
    const id=newOperationId(),started=performance.now();
    await owner.client.command.request({kind:'write',operation_id:id,channel_id:channelId,
      action:{kind:'invoke',bot:bot.client.authorId,catalog_revision:catalog.rows.find(row=>row.actor===bot.client.authorId).id,
        name:'morsbot ping',arguments:{},expires_at_ms:Date.now()+45000}});
    const result=await until(()=>owner.client.command.request({kind:'status',invocation_id:id}),value=>value.state==='completed');
    assert.equal(result.ephemeral_reply.action.ephemeral,true);
    assert.match(result.ephemeral_reply.action.body,/Morsbot command processing:/);
    assert.match(result.ephemeral_reply.action.body,/Waiting for your client/);
    assert.ok(!(await owner.client.message.list({channelId})).messages.some(row=>row.body.includes('Morsbot command processing:')));
    await owner.client.command.request({kind:'write',operation_id:newOperationId(),channel_id:channelId,
      action:{kind:'displayed',bot:bot.client.authorId,invocation:id,response_id:result.response_id,elapsed_ms:Math.round(performance.now()-started)}});
    const edited=await until(()=>owner.client.command.request({kind:'status',invocation_id:id}),
      value=>value.ephemeral_reply?.action.body.includes('Total request'));
    assert.equal(edited.response_id,result.response_id);
    assert.equal(edited.ephemeral_reply.action.ephemeral,true);
    assert.match(edited.ephemeral_reply.action.body,/Morsbot command processing:/);
    assert.match(edited.ephemeral_reply.action.body,/Morsbot → visible to you:/);
    assert.doesNotMatch(edited.ephemeral_reply.action.body,/Waiting for your client/);
    assert.ok(!(await owner.client.message.list({channelId})).messages.some(row=>row.body.includes('Morsbot command processing:') || row.body.includes('visible to you:')));

  } finally {stop.abort();await running;}
});
