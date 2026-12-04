import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,until} from './central-desktop-fixture.mjs';

test('an idle online Morsbot can receive a command after the initial offer expires',async t=>{
  const {owner,channel,review,catalog,check}=await joinedDesktop(t);
  const ping=catalog.commands.find(command=>command.name==='morsbot ping');
  assert.ok(ping);
  // Expiration is checked by the running hosts and server with their own clocks.
  await delay(305000);
  assert.ok((await check()).communities.some(community=>community.online));
  const requestId=newRequestId();
  await owner.client.bot.call({requestId,sourceScopeId:channel.scopeId,botIdentity:review.identityId,
    entities:[],invocation:{kind:'command',commandId:ping.commandId,arguments:'{}'}});
  const reply=await until(async()=>(await owner.client.bot.status(requestId)).messages?.messages[0]);
  assert.match(reply.text,/Waiting for your client/);
});
