import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {newRequestId} from '@pulchra/standard-library';
import {installationPrekeyScope} from '../desktop/central-commands.mjs';
import {joinedDesktop,until} from './central-desktop-fixture.mjs';

test('after offline key expiry a manual retry succeeds when the same bot returns',{timeout:450000},async t=>{
  const {owner,catalog,scopeId,channel,review,click,check}=await joinedDesktop(t);
  const install=await owner.client.bot.inspect({scopeId,botIdentity:review.identityId});
  const keyScope=installationPrekeyScope(scopeId,install.installationId);
  const available=async()=>(await owner.client.prekey.discover({scopeId:keyScope,ownerDevice:review.deviceId,after:''})).offers;
  const initial=await available();
  assert.ok(initial.length);
  // Use the real host's five-minute lifetime without adjusting device clocks.
  await click('Stop bot');
  await until(async()=>(await check()).phase==='Stopped');
  await delay(305000);
  const command=catalog.commands.find(item=>item.name==='levels view');
  const invoke=requestId=>owner.client.bot.call({requestId,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
    invocation:{kind:'command',commandId:command.commandId,arguments:'{}'}});
  assert.equal((await available()).length,0);
  await assert.rejects(invoke(newRequestId()),error=>error.status===503);
  await click('Start bot');
  await until(async()=>(await available()).length>0);
  const fresh=await available();
  assert.ok(fresh.some(item=>item.verified && !initial.some(old=>old.prekeyId===item.prekeyId)),'no fresh addressed invocation prekey');
  const requestId=newRequestId();
  await invoke(requestId);
  await until(async()=> (await owner.client.bot.status(requestId)).messages?.messages.some(message=>message.text.includes('0 total XP')));
});
