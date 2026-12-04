import test from 'node:test';
import assert from 'node:assert/strict';
import {permissionMask} from '@pulchra/standard-library/commands';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,until} from './central-desktop-fixture.mjs';
import {installationPrekeyScope} from '../desktop/central-commands.mjs';
import {cardDriver} from './central-command-driver.mjs';

test('a later member with no directory profile reads the community menu and receives a private reply',async t=>{
  const {owner,scopeId,channel,review,catalog,addMember}=await joinedDesktop(t);
  const member=await addMember('lateuser',{publishProfile:false});
  await until(async()=>{
    const state=await member.client.invite.refresh(member.redemption);
    if(state.keyStatus==='ready')return true;
    await owner.client.history.refresh({scopeId,produce:true});
  });
  const page=await member.client.bot.list({scopeId:channel.scopeId,after:''});
  const menu=page.items.find(item=>item.botIdentity===review.identityId);
  assert.equal(menu?.status,'available');
  assert.ok(menu.communityKeyEpoch);
  assert.deepEqual(menu.commands,catalog.commands);
  const keyScope=installationPrekeyScope(scopeId,menu.installationId);
  await until(async()=>{
    const offers=await member.client.prekey.discover({scopeId:keyScope,ownerDevice:review.deviceId,after:''});
    return offers.offers.some(offer=>offer.verified);
  });
  const invoke=Number(permissionMask(['useBotCommands']));
  assert.equal(BigInt(page.permissions)&BigInt(invoke),0n,'default members can discover the menu without command authority');
  await owner.client.message.sync(channel.scopeId,{catchUp:true});
  const policy=await owner.client.channel.postingMode(channel.scopeId);
  await owner.client.channel.access({scopeId:channel.scopeId,requestId:newRequestId(),revision:Number(policy.scopeRevision),
    subject:{kind:'member',identityId:member.identity.identityId},allow:invoke,deny:0});
  assert.equal(BigInt((await member.client.channel.capabilities(channel.scopeId)).permissions)&BigInt(invoke),BigInt(invoke));
  const result=await cardDriver(member.client,channel.scopeId,review,menu).command('morsbot ping');
  assert.match(result.messages.messages[0].text,/Waiting for your client/);
  await assert.rejects(owner.client.bot.openCall({scopeId:result.scopeId}),e=>e.status===403);
  const call={sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[]};
  await assert.rejects(member.client.bot.call({...call,requestId:newRequestId(),invocation:{
    kind:'command',commandId:menu.commands.find(c=>c.name==='community').commandId,arguments:'{}'}}),e=>e.status===403);

});
