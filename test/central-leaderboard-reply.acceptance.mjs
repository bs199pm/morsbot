import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,availableCatalog,untilRead} from './central-desktop-fixture.mjs';
import {openCard} from '../desktop/central-cards.mjs';

test('/leaderboard publishes exactly one public card and a non-display completion receipt',async t=>{
  const {owner,channel,review,catalog}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const client=owner.client,scopeId=channel.scopeId,requestId=newRequestId();
  await client.bot.call({requestId,sourceScopeId:scopeId,botIdentity:review.identityId,entities:[],
    invocation:{kind:'command',commandId:catalog.commands.find(row=>row.name==='leaderboard').commandId,arguments:'{}'}});
  const result=await untilRead(async()=>{const state=await client.bot.status(requestId);return state.messages?.messages.length && state;});
  assert.equal(result.messages.messages.length,1);
  const receipt=result.messages.messages[0];
  assert.equal(receipt.authorIdentity,review.identityId);
  assert.match(receipt.text,/^pulchra\.bot-public-reply\.v1\n/);
  const reference=JSON.parse(receipt.text.split('\n')[1]);
  assert.equal(reference.scopeId,scopeId);
  await client.message.sync(scopeId,{catchUp:true});
  const posts=(await client.message.read(scopeId)).messages.filter(row=>row.authorIdentity===review.identityId);
  assert.equal(posts.length,1,'Only the public leaderboard is posted to the channel');
  assert.equal(posts[0].operationId,reference.operationId);
  assert.match(JSON.stringify(openCard(posts[0].text).tree),/Leaderboard/);
  assert.ok(!posts.some(row=>row.text==='Published.'));
});
