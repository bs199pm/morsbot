import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,availableCatalog,observeChannelOffer,until} from './central-desktop-fixture.mjs';
import {openCard} from '../desktop/central-cards.mjs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

test('welcome and goodbye follow central membership changes',async t=>{
  const {owner,scopeId:root,channel,review,catalog,addMember,desktop,check}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const client=owner.client,scopeId=channel.scopeId;
  const row=(await client.channel.list({parentScopeId:root,after:0})).channels.find(r=>r.scopeId===scopeId);
  await client.channel.access({scopeId,requestId:newRequestId(),revision:Number(row.revision),subject:{kind:'member',identityId:review.identityId},allow:128,deny:0});
  const call=async invocation=>{
    const requestId=newRequestId();
    await client.bot.call({requestId,sourceScopeId:scopeId,botIdentity:review.identityId,entities:[],invocation});
    return requestId;
  };
  const open=await call({kind:'command',commandId:catalog.commands.find(c=>c.name==='welcome_leave manage').commandId,arguments:'{}'});
  const state=await until(async()=>{const r=await client.bot.status(open);return r.reply?.controls?.length && r;});
  const operationId=state.messages.messages[0].operationId;
  for(const message of ['welcome','leave']){
    await client.message.sync(state.scopeId,{catchUp:true});
    const current=(await client.message.get(state.scopeId,operationId)).message;
    const buttons=openCard(current.text).buttons,index=buttons.findIndex(b=>b.id==='welcome_leave.save'&&b.arguments.message===message);
    assert.notEqual(index,-1);
    await until(async()=>{
      const signed=await client.bot.replyState({scopeId:state.scopeId,operationId});
      return signed.objectRevision===current.objectRevision && signed.controls?.some(c=>c.actionId===buttons[index].actionId);
    });
    const request=await call({kind:'interaction',scopeId:state.scopeId,operationId,objectRevision:Number(current.objectRevision),
      actionId:buttons[index].actionId,values:{...JSON.parse(current.text).values,choice:'0',card_button:index}});
    await until(async()=>(await client.bot.status(request)).updatedSource);
    t.diagnostic('Saved '+message+' notice setting.');
  }
  const {identity}=await addMember('welcomed');
  async function notices(text){
    await client.message.sync(scopeId,{catchUp:true});
    return (await client.message.read(scopeId)).messages.filter(m=>m.authorIdentity===review.identityId && JSON.stringify(openCard(m.text).tree).includes(text));
  }
  await until(async()=>(await notices('We are glad you are here')).length===1);
  await client.message.sync(root,{catchUp:true});
  const removed=await client.member.remove({requestId:newRequestId(),scopeId:root,revision:Number((await client.community.ownership(root)).revision),identityId:identity.identityId});
  await client.channel.rotate({requestId:newRequestId(),scopeId,parentScopeId:root,parentRemovalSequence:Number(removed.sequence)});
  // Open the current channel's command catalog as the owner's application does.
  await observeChannelOffer(client,scopeId,review);
  await client.bot.list({scopeId,after:''});
  try{await until(async()=>(await notices('Thanks for being part')).length===1);}
  catch(error){
    const snapshot=JSON.parse(await readFile(path.join(desktop,'account','member-events',root+'.json'),'utf8'));
    t.diagnostic(JSON.stringify({pending:snapshot.pending.map(e=>e.type),members:snapshot.members.length,
      work:(await client.history.work({scopeId,after:''})).work.filter(w=>w.identityId===review.identityId).map(w=>({keyAvailable:w.keyAvailable,epoch:w.keyEpoch})),
      worker:(await check()).logs.slice(-8).map(l=>[l.text,l.fields.code])}));throw error;
  }
});

