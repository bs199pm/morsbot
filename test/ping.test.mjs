import test from 'node:test';
import assert from 'node:assert/strict';
import {MorsbotModule} from '../.build/modules/morsbot.js';

for(const transit of [1000,null])test('ping reports verified display time with '+(transit===null?'unknown':'known')+' transit',async()=>{
  const replies=[],edits=[];
  let acknowledge;
  await new MorsbotModule().ping({
    timing:{requestToReceivedMs:transit,queueMs:50,processingMs:0},channelId:'source',
    replyPrivate:async text=>replies.push(text),onDisplayed:callback=>{acknowledge=callback;},
    client:{message:{editPrivateReply:async(...args)=>edits.push(args)}}
  });
  assert.equal(replies.length,1);
  assert.match(replies[0],transit===null?/received: unavailable/:/received: ~1000.00 ms/);
  assert.match(replies[0],/Queue wait: 50.00 ms/);
  assert.equal(edits.length,0);
  await acknowledge({id:'receipt',responseId:'private-reply',elapsedMs:1500});
  assert.equal(edits.length,1);
  const [id,original,report,options]=edits[0];
  assert.equal(id,'private-reply');assert.equal(original,id);assert.equal(options.channelId,'source');
  assert.match(report.text,transit===null?/visible to you: unavailable/:/visible to you: ~450.00 ms/);
  assert.match(report.text,/visible: 1500 ms/);assert.doesNotMatch(report.text,/Waiting for/);
  assert.match(options.operationId,/^[a-f0-9]{32}$/);
});
