import test from 'node:test';
import assert from 'node:assert/strict';
import {readCommandStream} from '../desktop/command-reader.mjs';

test('reconnect retains completed commands and discovers subsequent commands',async()=>{
  const lifetime=new AbortController(),dispatched=[],retries=[];let connections=0;
  const client={bot:{async *invocationChanges(){
    if(++connections===1){yield ['first'];throw Object.assign(Error('Temporary'),{code:'unavailable'});}
    yield ['first','second'];
  },openCall:async({scopeId})=>({scopeId})}};
  await readCommandStream(client,'community',{signal:lifetime.signal,
    dispatch:async call=>{dispatched.push(call.scopeId);if(call.scopeId==='second')lifetime.abort();},
    consumed:()=>{},onRetry:(error,delay)=>retries.push([error.code,delay])});
  assert.deepEqual(dispatched,['first','second']);assert.equal(connections,2);
  assert.deepEqual(retries,[['unavailable',1000]]);
});

test('Stop cancels a reconnect delay immediately',async()=>{
  const lifetime=new AbortController();let connections=0;
  const client={bot:{async *invocationChanges(){connections++;throw Object.assign(Error('Temporary'),{code:'unavailable'});}}};
  await readCommandStream(client,'community',{signal:lifetime.signal,dispatch:async()=>{},consumed:()=>{},onRetry:()=>lifetime.abort()});
  assert.equal(connections,1);
});

test('invalid protocol data is not retried',async()=>{
  const failure=Object.assign(Error('Invalid'),{code:'invalid_response'});
  const client={bot:{async *invocationChanges(){throw failure;}}};
  await assert.rejects(readCommandStream(client,'community',{signal:new AbortController().signal,dispatch:async()=>{},consumed:()=>{},
    onRetry:()=>assert.fail('Must not retry invalid data')}),error=>error===failure);
});
