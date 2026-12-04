import assert from 'node:assert/strict';
import test from 'node:test';
import {openCard} from '../desktop/central-cards.mjs';
import {newRequestId} from '@pulchra/standard-library';
import {chooseModel,joinedDesktop,until,availableCatalog} from './central-desktop-fixture.mjs';

test('an owner invokes Morsbot module commands through its signed channel catalog',async t=>{
  const {catalog,owner,channel,review,scopeId:root}=await joinedDesktop(t,{beforeCatalog:availableCatalog,beforeInvite:(app,page)=>chooseModel(app,page,process.env.MORSBOT_TEST_MODEL)});
  const invoke=async(name,options)=>{
    const command=catalog.commands.find(c=>c.name===name);
    assert.ok(command,`Missing central command: ${name}`);
    const requestId=newRequestId();
    await owner.client.bot.call({requestId,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
      invocation:{kind:'command',commandId:command.commandId,arguments:JSON.stringify(options)}});
    return until(async()=>{const status=await owner.client.bot.status(requestId);return status.messages?.messages[0] && status;});
  };
  const account=await owner.client.server.session();
  const complaint=await invoke('trial complain',{accused:account.identityId,description:'Review this complaint'});
  assert.equal(complaint.messages.messages[0].text,'Trials are disabled.');
  const opened=await invoke('clean_streaks manage',{});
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
  await press('new');
  const saved=await press('create',{name:'Read daily',public:false});
  assert.ok(JSON.stringify(saved.tree).includes('Read daily'));
  const settings=await invoke('morsreply manage',{});
  scopeId=settings.scopeId;
  operationId=settings.messages.messages[0].operationId;
  const enabled=await press('toggle');
  assert.ok(JSON.stringify(enabled.tree).includes('AI replies enabled.'));
  const disabled=await press('toggle');
  assert.ok(JSON.stringify(disabled.tree).includes('AI replies disabled.'));
  // The community administrator authorizes embedded announcements in this channel.
  const row=(await owner.client.channel.list({parentScopeId:root,after:0})).channels.find(c=>c.scopeId===channel.scopeId);
  await owner.client.channel.access({requestId:newRequestId(),scopeId:channel.scopeId,revision:Number(row.revision),
    subject:{kind:'member',identityId:review.identityId},allow:2**7,deny:0});
  const noticeText=node=>node.id==='notice'?node.children.map(c=>c.text).join(''):node.children.map(noticeText).join('');
  for(const [name,notice] of [['clean_streaks','Saved. Milestones'],['daily_streak','Saved. Days finish']]){
    const settings=await invoke(name,{});
    scopeId=settings.scopeId;
    operationId=settings.messages.messages[0].operationId;
    const edited=await press('save',{choice:'0',enabled:true});
    assert.ok(noticeText(edited.tree).includes(notice),name+": "+noticeText(edited.tree));
  }
  const starboard=await invoke('starboard',{});
  scopeId=starboard.scopeId;
  operationId=starboard.messages.messages[0].operationId;
  const configured=await press('save',{choice:'0',enabled:true,threshold:1});
  assert.match(noticeText(configured.tree),/Settings apply when reactions change/);
  for(const [name,step,values,expected] of [
    ['trial','save',{enabled:false},'Settings saved.'],
    ['stats','save',{enabled:false},'Saved. Stats is disabled.'],
    ['levels','save',{enabled:false},'Saved. New activity uses these settings.'],
    ['roles','new',{},'Back to groups'],
    ['poll','start',{question:'Choose one',items:'[]'},'Add 2 to 10 distinct options'],
    ['welcome_leave manage',undefined,{choice:'0'},'Saved.'],
    ['games',button=>button.id==='games.twenty_forty_eight' && button.arguments.step==='select',{},'2048']
  ])await t.test(name,async()=>{
    const result=await invoke(name,{});
    scopeId=result.scopeId;
    operationId=result.messages.messages[0].operationId;
    const card=step===null?openCard(result.messages.messages[0].text):await press(step,values);
    assert.ok(JSON.stringify(card.tree).includes(expected),name+': '+noticeText(card.tree));
    if(name==='games'){
      const nodes=node=>[node,...node.children.flatMap(nodes)];
      const slide=nodes(card.tree).find(n=>n.id?.startsWith('slide-') && n.attributes?.disabled===undefined);
      assert.ok(slide,'The initial 2048 board must have a legal move.');
      const moved=await press(b=>b.arguments.step==='move' && b.arguments.direction===slide.id.slice(6));
      assert.ok(moved.buttons.some(b=>b.arguments.step==='move' && b.arguments.version===1));
    }
  });
});
