import test from 'node:test';
import assert from 'node:assert/strict';
import {createFixture} from './fixture.mjs';

test('community icon descriptions survive concurrent messaging commits',{timeout:180000},async t=>{
  const conflicts=[];
  const {bot,channelId}=await createFixture(t,{includeUser:false,onNativeLog(name,message,options){
    if(options?.fields?.route==='/native/assets' && options.fields.error?.status===409) conflicts.push(message);
  }});
  const describe=()=>bot.client.asset.get({kind:'describe',asset:{kind:'community_icon'}});
  const expected=await describe();
  await Promise.all([
    (async()=>{for(let i=0;i<20;i++) await bot.client.message.send(`Asset read concurrency check ${i}`,{channelId});})(),
    (async()=>{for(let i=0;i<60;i++) assert.deepEqual(await describe(),expected);})(),
  ]);
  assert.deepEqual(conflicts,[],'Metadata reads should absorb transient snapshot conflicts before they reach the SDK');
});
