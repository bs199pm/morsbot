import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,chooseModel,availableCatalog,until} from './central-desktop-fixture.mjs';
import {cardDriver} from './central-command-driver.mjs';

test('the selected local model answers an encrypted channel mention through Morsbot',async t=>{
  const {owner,channel,catalog,review,check}=await joinedDesktop(t,{beforeCatalog:availableCatalog,
    beforeInvite:(app,page)=>chooseModel(app,page,process.env.MORSBOT_TEST_MODEL)});
  const client=owner.client,scopeId=channel.scopeId,driver=cardDriver(client,scopeId,review,catalog);
  const settings=await driver.command('morsreply manage');
  assert.match(await driver.press(settings.scopeId,settings.messages.messages[0].operationId,'toggle'),/AI replies enabled/);
  const text='<@'+review.identityId+'> What is 17 plus 26? Reply with only the number.';
  await client.message.send({scopeId,requestId:newRequestId(),text});
  const botIsTyping=async()=>(await client.signals.list({scopeId,kind:'typing',after:''})).items
    .some(item=>item.identityId===review.identityId);
  await until(botIsTyping);
  const answer=await until(async()=>{
    await client.message.sync(scopeId,{catchUp:true});
    const messages=(await client.message.read(scopeId)).messages,question=messages.find(m=>m.text===text);
    return question && messages.find(m=>m.authorIdentity===review.identityId && m.replyTo===question.operationId);
  },180).catch(async e=>{throw Error('Missing AI reply: '+JSON.stringify((await check()).logs.slice(-6).map(l=>l.text)),{cause:e});});
  assert.match(answer.text,/\b43\b/);
  assert.equal(await botIsTyping(),false,'Morsbot cleared typing before posting its answer');
});
