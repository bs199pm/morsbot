import assert from 'node:assert/strict';
import test from 'node:test';
import {openCard} from '../desktop/central-cards.mjs';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,until,availableCatalog} from './central-desktop-fixture.mjs';

test('roles saves the chosen channel and gates publishing on saved posting permission',async t=>{
  const {catalog,owner,channel,review,scopeId:root}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const initial=(await owner.client.channel.list({parentScopeId:root,after:0})).channels.find(c=>c.scopeId===channel.scopeId);
  await owner.client.channel.access({requestId:newRequestId(),scopeId:channel.scopeId,revision:Number(initial.revision),
    subject:{kind:'member',identityId:review.identityId},allow:0,deny:2**7});
  const invoke=async(name,options)=>{
    const command=catalog.commands.find(c=>c.name===name);
    assert.ok(command,`Missing central command: ${name}`);
    const requestId=newRequestId();
    await owner.client.bot.call({requestId,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
      invocation:{kind:'command',commandId:command.commandId,arguments:JSON.stringify(options)}});
    return until(async()=>{const status=await owner.client.bot.status(requestId);return status.messages?.messages[0] && status;});
  };
  const opened=await invoke('roles',{});
  let scopeId=opened.scopeId,operationId=opened.messages.messages[0].operationId;
  const read=async()=>{
    await owner.client.message.sync(scopeId,{catchUp:true});
    return (await owner.client.message.get(scopeId,operationId)).message;
  };
  const press=async(step,values={})=>{
    const message=await read(),form=JSON.parse(message.text),{buttons}=openCard(message.text);
    const index=buttons.findIndex(button=>typeof step==='function'?step(button):button.arguments.step===step);
    assert.notEqual(index,-1,`Missing card action: ${step}`);
    const {actionId}=buttons[index],revision=Number(message.objectRevision);
    await until(async()=>(await owner.client.bot.replyState({scopeId,operationId})).controls?.some(c=>c.actionId===actionId));
    const requestId=newRequestId();
    await owner.client.bot.call({requestId,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
      invocation:{kind:'interaction',scopeId,operationId,objectRevision:revision,actionId,values:{...form.values,...values,card_button:index}}});
    await until(async()=>{const status=await owner.client.bot.status(requestId);return status.updatedSource;});
    const edited=await read();
    assert.equal(Number(edited.objectRevision),revision+1);
    return openCard(edited.text);
  };
  const nodes=node=>[node,...node.children.flatMap(nodes)];
  const card=()=>read().then(message=>openCard(message.text));
  const publish=tree=>nodes(tree).find(node=>node.id==='publish');
  const channelValue=tree=>nodes(tree).find(node=>node.field?.name==='channel')?.field.value;
  assert.notEqual(publish((await card()).tree).attributes.disabled,undefined,'Publish must be disabled without a saved channel');
  const saved=await press('channel',{choice:'0'});
  assert.ok(channelValue(saved.tree),'Saving must retain the selected channel even when posting permission is missing');
  assert.notEqual(publish(saved.tree).attributes.disabled,undefined,'Publish must stay disabled without permission');
  assert.ok(JSON.stringify(saved.tree).includes('Share media'));
  const reopened=await invoke('roles',{});
  scopeId=reopened.scopeId;operationId=reopened.messages.messages[0].operationId;
  assert.equal(channelValue((await card()).tree),channelValue(saved.tree));
  const row=(await owner.client.channel.list({parentScopeId:root,after:0})).channels.find(c=>c.scopeId===channel.scopeId);
  await owner.client.channel.access({requestId:newRequestId(),scopeId:channel.scopeId,revision:Number(row.revision),
    subject:{kind:'member',identityId:review.identityId},allow:2**7,deny:0});
  const permitted=await invoke('roles',{});
  assert.equal(publish(openCard(permitted.messages.messages[0].text).tree).attributes.disabled,undefined);
});
