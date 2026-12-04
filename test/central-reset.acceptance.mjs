import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {permissionMask} from '@pulchra/standard-library/commands';
import {joinedDesktop,availableCatalog} from './central-desktop-fixture.mjs';
import {cardDriver} from './central-command-driver.mjs';

test('confirmed community reset removes the previewed channels and preserves a hidden channel',async t=>{
  const {owner,scopeId:root,channel,review,catalog}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const client=owner.client,roleId='role_'+'c'.repeat(51)+'a';
  const revision=async()=>{await client.message.sync(root,{catchUp:true});return Number((await client.community.ownership(root)).revision);};
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',roleId,roleRevision:0,position:30,
    name:'Channel managers',permissions:Number(permissionMask(['manageChannels','manageChannelOverrides']))}});
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'assign',roleId,roleRevision:1,identityId:review.identityId}});
  const groupId='cg_'+newRequestId(),emptyGroup='cg_'+newRequestId();
  for(const id of [groupId,emptyGroup])await client.groups.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',group:{id,name:id===groupId?'Mixed':'Empty',description:'',position:0}}});
  const create=async(name,privateChannel,group)=>client.channel.create({requestId:newRequestId(),parentScopeId:root,parentRevision:await revision(),name,private:privateChannel,...(group?{groupId:group}:{})});
  const secret=await create('Members only',true,groupId);
  const visible=await create('Disposable public room',false);
  await availableCatalog(client,visible.scopeId,review);
  const {command,press}=cardDriver(client,channel.scopeId,review,catalog);
  const opened=await command('community'),args=[opened.scopeId,opened.messages.messages[0].operationId];
  const preview=await press(...args,'review-reset');
  assert.match(preview,/Disposable public room/);
  assert.doesNotMatch(preview,/Members only/);
  const summary=await press(...args,'confirm-reset',{confirmation:'RESET'});
  assert.match(summary,/Reset verified/);
  assert.match(summary,/1 category retained/);
  await client.message.sync(channel.scopeId,{catchUp:true});
  const rows=(await client.channel.list({parentScopeId:root,after:0})).channels;
  assert.deepEqual(new Set(rows.map(r=>r.scopeId)),new Set([channel.scopeId,secret.scopeId]));
  assert.equal(rows.find(r=>r.scopeId===secret.scopeId).name,'Members only');
  assert.equal(rows.find(r=>r.scopeId===secret.scopeId).groupId,groupId);
  assert.deepEqual((await client.groups.read(root)).items.map(g=>g.id),[groupId]);
  assert.equal(rows.find(r=>r.scopeId===channel.scopeId).name,'general');
});
