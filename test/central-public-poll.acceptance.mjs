import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {newRequestId} from '@pulchra/standard-library';
import {openCard} from '../desktop/central-cards.mjs';
import {joinedDesktop,availableCatalog,until} from './central-desktop-fixture.mjs';

test('the bot publishes an interactive poll into its authorized channel',async t=>{
  const {owner,channel,scopeId:root,review,catalog,click}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const client=owner.client,scopeId=channel.scopeId;
  const row=(await client.channel.list({parentScopeId:root,after:0})).channels.find(c=>c.scopeId===scopeId);
  await client.channel.access({requestId:newRequestId(),scopeId,revision:Number(row.revision),
    subject:{kind:'member',identityId:review.identityId},allow:2**7,deny:0});
  const call=async invocation=>{
    const requestId=newRequestId();
    await client.bot.call({requestId,sourceScopeId:scopeId,botIdentity:review.identityId,entities:[],invocation});
    return requestId;
  };
  const request=await call({kind:'command',commandId:catalog.commands.find(c=>c.name==='poll').commandId,arguments:'{}'});
  const setup=await until(async()=>{const r=await client.bot.status(request);return r.reply?.controls?.length && r;});
  const initial=setup.messages.messages[0],form=JSON.parse(initial.text),{buttons}=openCard(initial.text);
  const index=buttons.findIndex(b=>b.arguments.step==='start');
  assert.notEqual(index,-1);
  await call({kind:'interaction',scopeId:setup.scopeId,operationId:initial.operationId,objectRevision:1,actionId:buttons[index].actionId,
    values:{...form.values,card_button:index,question:'Choose a color',items:'["Blue","Red"]',duration:1,unit:'hours',live:true,allow_changes:false}});
  const ballot=await until(async()=>{
    await client.message.sync(scopeId,{catchUp:true});
    return (await client.message.read(scopeId)).messages.find(m=>m.authorIdentity===review.identityId && m.text.includes('pulchra.bot-form.v1'));
  });
  assert.match(JSON.stringify(openCard(ballot.text).tree),/Choose a color/);
  const state=await until(async()=>{const r=await client.bot.replyState({scopeId,operationId:ballot.operationId});return r.controls?.length && r;});
  assert.ok(state.controls?.length,'A channel member must receive the signed vote controls.');
  const voteButtons=openCard(ballot.text).buttons,blue=voteButtons.findIndex(b=>b.arguments.choice===0);
  assert.notEqual(blue,-1);
  const vote=await call({kind:'interaction',scopeId,operationId:ballot.operationId,objectRevision:1,
    actionId:voteButtons[blue].actionId,values:{...JSON.parse(ballot.text).values,card_button:blue}});
  await until(async()=>(await client.bot.status(vote)).updatedSource);
  const {message}=await client.message.get(scopeId,ballot.operationId);
  assert.equal(message.objectRevision,'2');
  assert.match(JSON.stringify(openCard(message.text).tree),/1 vote/);
  const voted=openCard(message.text);
  const end=voted.buttons.findIndex(button=>button.arguments.step==='end');
  assert.notEqual(end,-1);
  await until(async()=>{
    const reply=await client.bot.replyState({scopeId,operationId:ballot.operationId});
    return reply.objectRevision===message.objectRevision && reply.controls?.some(c=>c.actionId===voted.buttons[end].actionId);
  });
  const endRequest=await call({kind:'interaction',scopeId,operationId:ballot.operationId,objectRevision:2,
    actionId:voted.buttons[end].actionId,values:{...JSON.parse(message.text).values,card_button:end}});
  await until(async()=>(await client.bot.status(endRequest)).updatedSource);
  await client.message.sync(scopeId,{catchUp:true});
  const results=(await client.message.read(scopeId)).messages.filter(m=>m.operationId!==ballot.operationId &&
    m.authorIdentity===review.identityId && JSON.stringify(openCard(m.text).tree).includes('Choose a color'));
  assert.equal(results.length,1,'Closing the poll must publish one final result.');
  assert.match(JSON.stringify(openCard(results[0].text).tree),/1 vote/);
  const board=await call({kind:'command',commandId:catalog.commands.find(c=>c.name==='leaderboard').commandId,arguments:'{}'});
  await until(async()=>(await client.bot.status(board)).messages.messages.some(m=>m.text.startsWith('pulchra.bot-public-reply.v1\n')));
  await client.message.sync(scopeId,{catchUp:true});
  const standings=(await client.message.read(scopeId)).messages.find(m=>m.operationId!==ballot.operationId &&
    m.authorIdentity===review.identityId && m.text.includes('pulchra.bot-form.v1') &&
    JSON.stringify(openCard(m.text).tree).toLowerCase().includes('leaderboard'));
  assert.ok(standings,'The leaderboard must be visible in the invoking channel.');
  const timedRequest=await call({kind:'command',commandId:catalog.commands.find(c=>c.name==='poll').commandId,arguments:'{}'});
  const timed=await until(async()=>{const r=await client.bot.status(timedRequest);return r.reply?.controls?.length && r;});
  const draft=timed.messages.messages[0],actions=openCard(draft.text).buttons,start=actions.findIndex(b=>b.arguments.step==='start');
  const publish=await call({kind:'interaction',scopeId:timed.scopeId,operationId:draft.operationId,objectRevision:1,
    actionId:actions[start].actionId,values:{...JSON.parse(draft.text).values,card_button:start,question:'Restart deadline',
      items:'["Yes","No"]',duration:1,unit:'minutes',live:true,allow_changes:false}});
  await until(async()=>(await client.bot.status(publish)).messages.messages.some(m=>m.text==='Published.'));
  await click('Stop bot');
  await click('Start bot');
  const deadline=Date.now()+90000;
  for(;;){
    await client.message.sync(scopeId,{catchUp:true});
    const matching=(await client.message.read(scopeId)).messages.filter(m=>m.authorIdentity===review.identityId &&
      m.text.includes('pulchra.bot-form.v1') && JSON.stringify(openCard(m.text).tree).includes('Restart deadline'));
    if(matching.length===2){
      assert.equal(matching.filter(m=>openCard(m.text).buttons.length===0).length,1,'One passive final result must follow the ballot.');
      break;
    }
    assert.ok(Date.now()<deadline,'Poll results did not appear after restart and expiry.');
    await delay(2000);
  }
});
