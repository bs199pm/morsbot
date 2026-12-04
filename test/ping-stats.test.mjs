import test from 'node:test';
import assert from 'node:assert/strict';
import {MorsbotModule} from '../.build/modules/morsbot.js';

test('ping skips legacy trace reads and retries the exact same report bytes', async () => {
  let displayed, reads=0;
  const edits=[];
  await new MorsbotModule().ping({id:'a'.repeat(64),channelId:'b'.repeat(64),timing:{requestToReceivedMs:20,queueMs:1,processingMs:2},
    onDisplayed:callback=>{displayed=callback;},replyPrivate:async()=>{},
    client:{command:{request:async()=>{reads++;}},message:{editPrivateReply:async(...args)=>{
      edits.push(args);if(edits.length===1)throw new Error('Uncertain delivery');
    }}}});
  const receipt={responseId:'c'.repeat(64),elapsedMs:100};
  await assert.rejects(displayed(receipt),/Uncertain delivery/);
  await displayed(receipt);
  assert.equal(reads,0);
  assert.deepEqual(edits[0],edits[1]);
  assert.match(edits[1][2].text,/first reply visible: 100 ms/);
  assert.equal(edits[1][2].embedHtml,undefined);
});
