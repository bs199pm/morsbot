import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {openCard} from '../desktop/central-cards.mjs';
import {joinedDesktop,availableCatalog,until,untilRead} from './central-desktop-fixture.mjs';
import {newRequestId} from '@pulchra/standard-library';

test('an allowed private source reposts once to the configured public Starboard and retracts below threshold',async t=>{
  const {owner,channel,scopeId:root,review,catalog,desktop}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const client=owner.client,destination=channel.scopeId;
  const allow=async(scopeId,bits)=>{
    await client.message.sync(scopeId);
    const item=(await client.channel.list({parentScopeId:root,after:0})).channels.find(c=>c.scopeId===scopeId);
    await client.channel.access({requestId:newRequestId(),scopeId,revision:Number(item.revision),
      subject:{kind:'member',identityId:review.identityId},allow:bits,deny:0});
  };
  await allow(destination,2**7);
  const invoke=async invocation=>{
    const requestId=newRequestId();
    await client.bot.call({requestId,sourceScopeId:destination,botIdentity:review.identityId,entities:[],invocation});
    return requestId;
  };
  const request=await invoke({kind:'command',commandId:catalog.commands.find(c=>c.name==='starboard').commandId,arguments:'{}'});
  const setup=await until(async()=>{const r=await client.bot.status(request);return r.reply?.controls?.length && r;});
  const msg=setup.messages.messages[0],{buttons}=openCard(msg.text),index=buttons.findIndex(b=>b.arguments.step==='save');
  const save=await invoke({kind:'interaction',scopeId:setup.scopeId,operationId:msg.operationId,objectRevision:1,
    actionId:buttons[index].actionId,values:{...JSON.parse(msg.text).values,choice:'0',enabled:true,threshold:1,remove_below:true,card_button:index}});
  await until(async()=>(await client.bot.status(save)).updatedSource);
  const saved=(await client.message.get(setup.scopeId,msg.operationId)).message;
  assert.match(JSON.stringify(openCard(saved.text).tree),/Settings apply when reactions change/);
  await client.message.sync(root);
  const source=(await client.channel.create({requestId:newRequestId(),parentScopeId:root,parentRevision:Number((await client.community.ownership(root)).revision),
    name:'Private test source',description:'Accessible to the authorized bot',private:true,nsfw:false,anonymous:false})).scopeId;
  await allow(source,1);
  await untilRead(async()=>(await client.history.work({scopeId:source,after:''})).work.some(item=>item.deviceId===review.deviceId && item.keyAvailable));
  const cursor=path.join(desktop,'account','channel-events',root,source+'.json');
  await until(async()=>{try{return JSON.parse(await readFile(cursor)).through;}catch(e){if(e.code==='ENOENT')return false;throw e;}});
  const quote='Private source approved Starboard quotation';
  await client.message.send({requestId:newRequestId(),scopeId:source,text:quote});
  await client.message.sync(source);
  const post=(await client.message.read(source)).messages.find(m=>m.text===quote);
  const react=async(active,revision)=>client.message.react({requestId:newRequestId(),scopeId:source,operationId:post.operationId,reaction:'⭐',active,revision});
  await react(true,0);
  const quotes=async()=>{
    await client.message.sync(destination);
    return (await client.message.read(destination)).messages.filter(m=>m.authorIdentity===review.identityId && JSON.stringify(openCard(m.text).tree).includes(quote));
  };
  await until(async()=>(await quotes()).length===1);
  await react(false,1);
  await until(async()=>(await quotes()).length===0);
});
