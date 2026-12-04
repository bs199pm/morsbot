import assert from 'node:assert/strict';
import test from 'node:test';
import {newRequestId, permissionMask} from '@pulchra/standard-library';
import {joinedDesktop,availableCatalog,until} from './central-desktop-fixture.mjs';
import {installationPrekeyScope} from '../desktop/central-commands.mjs';

test('a community owner clears a matching channel message through Morsbot',async t=>{
  const {catalog,owner,channel,review,scopeId:root}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const command=catalog.commands.find(item=>item.name==='morsbot clear');
  assert.ok(command,'the installed bot must offer morsbot clear');
  const identity=await owner.client.server.session();
  const scopeId=channel.scopeId;
  const text='Temporary moderation test message';
  await owner.client.message.send({requestId:newRequestId(),scopeId,text});
  const visible=async()=>{
    await owner.client.message.sync(scopeId);
    return (await owner.client.message.read(scopeId)).messages.some(item=>item.text===text);
  };
  assert.ok(await visible());
  const invoke=async()=>{
    const requestId=newRequestId();
    await owner.client.bot.call({requestId,sourceScopeId:scopeId,botIdentity:review.identityId,entities:[],
      invocation:{kind:'command',commandId:command.commandId,arguments:JSON.stringify({user:identity.identityId,days:1})}});
    return until(async()=>(await owner.client.bot.status(requestId)).messages?.messages[0]);
  };
  const moderate=Number(permissionMask(['moderateMessages']));
  const view=Number(permissionMask(['viewChannels']));
  async function setBotAccess(channelId,allow,deny){
    const listing=await owner.client.channel.list({parentScopeId:root,after:0});
    const target=listing.channels.find(item=>item.scopeId===channelId);
    assert.ok(target?.revision);
    await owner.client.channel.access({requestId:newRequestId(),scopeId:channelId,revision:Number(target.revision),
      subject:{kind:'member',identityId:review.identityId},allow,deny});
  }
  // The approved installation already grants moderation. Exercise a channel denial,
  // then remove it so the second invocation uses the inherited permission.
  await setBotAccess(scopeId,0,moderate);
  assert.match((await invoke()).text,/denied deletion/);
  assert.ok(await visible());
  await setBotAccess(scopeId,0,0);
  await owner.client.message.sync(root);
  const privateChannel=await owner.client.channel.create({requestId:newRequestId(),parentScopeId:root,
    parentRevision:Number((await owner.client.community.ownership(root)).revision),name:'Private moderation',
    description:'Explicit membership required',private:true,nsfw:false,anonymous:false});
  await owner.client.bot.list({scopeId:privateChannel.scopeId,after:''});
  const commandOffers=async()=>{
    const ids=[];
    let after='';
    do{
      const page=await owner.client.prekey.discover({scopeId:installationPrekeyScope(root,catalog.installationId),ownerDevice:review.deviceId,after});
      ids.push(...page.offers.map(offer=>offer.prekeyId));
      if(!page.hasMore)break;
      assert.ok(page.next && page.next!==after);
      after=page.next;
    }while(after);
    return ids;
  };
  const beforeDenied=await commandOffers();
  await assert.rejects(owner.client.bot.call({requestId:newRequestId(),sourceScopeId:privateChannel.scopeId,
    botIdentity:review.identityId,entities:[],invocation:{kind:'command',commandId:command.commandId,arguments:'{}'}}),error=>error.status===403);
  const afterDenied=await commandOffers();
  assert.ok(beforeDenied.every(id=>afterDenied.includes(id)),`private denial consumed an offer (${beforeDenied.length} before, ${afterDenied.length} after)`);
  // An established caller–bot window can legitimately leave no unused offers.
  // Exercise that caller's authorized channel immediately after the private denial.
  const reply=await invoke();
  assert.match(reply.text,/^Deleted 1 message in the selected channel\.$/);
  assert.equal(await visible(),false);
  await owner.client.message.sync(root);
  const added=await owner.client.channel.create({requestId:newRequestId(),parentScopeId:root,
    parentRevision:Number((await owner.client.community.ownership(root)).revision),name:'Later public channel',
    description:'Created while Morsbot is running',private:false,nsfw:false,anonymous:false});
  // Public channels can open their community-wrapped key without a per-device
  // prekey offer. Exercise the real picker/call workflow instead of waiting for
  // an optional delivery mechanism. Private grant checks below remain explicit.
  await availableCatalog(owner.client,added.scopeId,review);
  const requestId=newRequestId();
  await owner.client.bot.call({requestId,sourceScopeId:added.scopeId,botIdentity:review.identityId,entities:[],
    invocation:{kind:'command',commandId:command.commandId,arguments:'{}'}});
  const result=await until(async()=>(await owner.client.bot.status(requestId)).messages?.messages[0]);
  assert.match(result.text,/^Deleted 0 messages in the selected channel\.$/);
  await owner.client.message.sync(privateChannel.scopeId);
  await setBotAccess(privateChannel.scopeId,view,moderate);
  // This is the same member-specific View override submitted by the channel editor.
  // The normal bot worker must receive the invitation and prepare its own offer.
  // Saving View is the entire moderator workflow. Reading the work queue observes
  // delivery without opening the bot picker or supplying any cryptographic material.
  let consecutiveUnavailable=0;
  await until(async()=>{
    let page;
    try {
      page=await owner.client.history.work({scopeId:privateChannel.scopeId,after:''});
      consecutiveUnavailable=0;
    } catch(error) {
      // Only repeat this read. The channel permission change already succeeded.
      if(error.status!==503 || ++consecutiveUnavailable>4)throw error;
      return false;
    }
    return page.work.some(item=>item.deviceId===review.deviceId && item.keyAvailable);
  });
  const allowed=await owner.client.bot.list({scopeId:privateChannel.scopeId,after:''});
  assert.ok(allowed.items.some(item=>item.botIdentity===review.identityId && item.status==='available'));
  await owner.client.message.send({requestId:newRequestId(),scopeId:privateChannel.scopeId,text:'Private moderation control'});
  const privateRequest=newRequestId();
  await owner.client.bot.call({requestId:privateRequest,sourceScopeId:privateChannel.scopeId,botIdentity:review.identityId,
    entities:[],invocation:{kind:'command',commandId:command.commandId,arguments:'{}'}});
  const privateReply=await until(async()=>(await owner.client.bot.status(privateRequest)).messages?.messages[0]);
  assert.match(privateReply.text,/denied deletion/);
  await owner.client.message.sync(privateChannel.scopeId);
  assert.ok((await owner.client.message.read(privateChannel.scopeId)).messages.some(item=>item.text==='Private moderation control'));
  await setBotAccess(privateChannel.scopeId,0,0);
  const revoked=await owner.client.bot.list({scopeId:privateChannel.scopeId,after:''});
  assert.ok(!revoked.items.some(item=>item.botIdentity===review.identityId));
  await assert.rejects(owner.client.bot.call({requestId:newRequestId(),sourceScopeId:privateChannel.scopeId,
    botIdentity:review.identityId,entities:[],invocation:{kind:'command',commandId:command.commandId,arguments:'{}'}}),error=>error.status===403);
});
