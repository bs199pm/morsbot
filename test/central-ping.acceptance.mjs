import assert from 'node:assert/strict';
import test from 'node:test';
import {createInterface} from 'node:readline';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,until} from './central-desktop-fixture.mjs';

test('Morsbot edits the same private ping in a channel created before admission after an authenticated display receipt',async t=>{
  let offerReads=0;
  const announced=new Set();
  const {catalog,scopeId,owner,ownerCredentials,channel,review,check}=await joinedDesktop(t,{preexistingChannel:true,observeRequest(method,url){
    if(method==='GET' && url.startsWith('/v1/prekeys/'))offerReads++;
    if(method==='GET' && url.startsWith('/v1/changes?'))return (status,response)=>{
      if(status!==200)return;
      const lines=createInterface({input:response});
      lines.on('error',()=>lines.close());
      lines.on('line',line=>{
        const match=/^data: bot-call\/scope_[a-z2-7]{52}\/(scope_[a-z2-7]{52})$/.exec(line);
        if(match)announced.add(match[1]);
      });
      response.once('close',()=>lines.close());
    };
  }});
  const ping=catalog.commands.find(c=>c.name==='morsbot ping');
  assert.ok(ping,'Morsbot advertises its latency command');
  const pingId=newRequestId();
  const submitted=performance.now();
  await owner.client.bot.call({requestId:pingId,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
    invocation:{kind:'command',commandId:ping.commandId,arguments:JSON.stringify({requestedAtMs:Date.now()})}});
  const submitMs=Math.round(performance.now()-submitted);
  const initial=await until(async()=>{
    const status=await owner.client.bot.status(pingId);
    return status.messages?.messages.length && status;
  });
  const firstMs=Math.round(performance.now()-submitted);
  const response=initial.messages.messages[0];
  assert.match(response.text,/Waiting for your client/);
  await owner.client.bot.replyAction({requestId:newRequestId(),scopeId:initial.scopeId,operationId:response.operationId,change:{kind:'displayed',elapsedMilliseconds:1732}});
  const receiptMs=Math.round(performance.now()-submitted)-firstMs;
  await until(async()=>{
    const status=await owner.client.bot.status(pingId);
    assert.equal(status.messages.messages.length,1);
    const updated=status.messages.messages[0];
    assert.equal(updated.operationId,response.operationId);
    return updated.objectRevision==='2' && updated.text.includes('1732 ms');
  });
  t.diagnostic(`Call submission took ${submitMs} ms, display receipt write took ${receiptMs} ms. SDK observed first reply at ${firstMs} ms and edited report at ${Math.round(performance.now()-submitted)} ms. ${response.text.split('\n').find(line=>line.startsWith('Queue wait:'))}`);
  await owner.client.account.lock();
  await owner.client.account.unlock({passphrase:ownerCredentials.passphrase});
  assert.equal((await owner.client.account.session()).phase,'authenticated');
  const restored=await owner.client.bot.status(pingId);
  assert.equal(restored.messages.messages[0]?.operationId,response.operationId);
  assert.match(restored.messages.messages[0].text,/1732 ms/);
  assert.match(response.text,/Morsbot received: ~[0-9.]+ ms/);
  // A later invocation by the same caller has its own reply and display receipt,
  // even when the protected encryption session survives a lock/unlock.
  const nextId=newRequestId();
  const nextCall={requestId:nextId,catalogScopeId:scopeId,expectedCatalogRevision:catalog.catalogRevision,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
    invocation:{kind:'command',commandId:ping.commandId,arguments:JSON.stringify({requestedAtMs:Date.now()})}};
  await assert.rejects(owner.client.bot.call({...nextCall,requestId:newRequestId(),expectedCatalogRevision:'0'}),
    error=>error.status===403,'The host rejects a stale selected catalog before issuing the command');
  const priorReads=offerReads;
  const warmStart=performance.now();
  const next=await owner.client.bot.call(nextCall);
  assert.equal(offerReads,priorReads,'repeat invocation must reuse the established session after unlock');
  assert.notEqual(next.scopeId,restored.scopeId);
  const second=await until(async()=>{
    const status=await owner.client.bot.status(nextId);
    return status.messages?.messages.length && status;
  });
  t.diagnostic(`Repeat request to SDK-visible reply took ${Math.round(performance.now()-warmStart)} ms with no new prekey fetch during submission.`);
  assert.equal(second.messages.messages.length,1);
  assert.ok(announced.has(initial.scopeId) && announced.has(next.scopeId),
    'Both commands must wake the bot directly on its authenticated event stream');
  assert.match(second.messages.messages[0].text,/Morsbot received:/);
  assert.notEqual(second.messages.messages[0].operationId,response.operationId);
  assert.equal((await owner.client.bot.call(nextCall)).scopeId,next.scopeId);
  // The second call established the short-lived key. A third must use it
  // after unlock while keeping both private responses independently readable.
  await owner.client.account.lock();
  await owner.client.account.unlock({passphrase:ownerCredentials.passphrase});
  const thirdId=newRequestId();
  const third=await owner.client.bot.call({...nextCall,requestId:thirdId});
  assert.notEqual(third.scopeId,next.scopeId);
  assert.equal(offerReads,priorReads);
  await until(async()=>{
    const status=await owner.client.bot.status(thirdId);
    return status.messages?.messages.some(message=>message.text.includes('Morsbot received:'));
  });
  assert.equal((await owner.client.bot.status(nextId)).messages.messages[0].operationId,second.messages.messages[0].operationId);
  const metrics=(await check()).metrics;
  assert.equal(metrics.displaySamples,1);
  assert.equal(metrics.displayTotalMs,1732);
});
