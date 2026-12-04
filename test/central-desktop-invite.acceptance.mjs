import assert from 'node:assert/strict';
import test from 'node:test';
import {centralInviteUri,newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,until} from './central-desktop-fixture.mjs';

test('desktop invite field requests Morsbot permissions and resumes the approved installation',async t=>{
  const {page,owner,scopeId,review,channel,catalog,click,check}=await joinedDesktop(t,{restartPending:true,installedServer:true});
  const restart=catalog.commands.find(command=>command.name==='morsbot restart');
  assert.ok(restart);
  await page.getByText('Invited community',{exact:true}).first().waitFor();
  await click('Stop bot');
  await until(async()=>(await check()).phase==='Stopped');
  const invocation=newRequestId();
  await owner.client.bot.call({requestId:invocation,sourceScopeId:channel.scopeId,botIdentity:review.identityId,
    entities:[],invocation:{kind:'command',commandId:restart.commandId,arguments:'{}'}});
  await click('Start bot');
  const firstStart=await until(async()=>{const state=await check();return state.communities.some(c=>c.id===scopeId&&c.online)&&state.startedAt;});
  await until(async()=>{
    const status=await owner.client.bot.status(invocation);
    const replies=status.messages?.messages ?? [];
    if (!replies.length) return false;
    assert.equal(replies.length,1);assert.match(replies[0].text,/Restarting Morsbot/);return true;
  });
  await until(async()=>{const state=await check();return state.startedAt>firstStart&&state.communities.some(c=>c.id===scopeId&&c.online);});
  await page.evaluate(()=>window.morsbot.modules({disabledModules:['morsreply'],disabledCommands:['morsbot kill']}));
  const kill=catalog.commands.find(command=>command.name==='morsbot kill');
  const disabledCall=newRequestId();
  await owner.client.bot.call({requestId:disabledCall,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
    invocation:{kind:'command',commandId:kill.commandId,arguments:'{}'}});
  await until(async()=>{
    const state=await owner.client.bot.status(disabledCall);
    if (!state.messages?.messages.length) return false;
    assert.equal(state.messages.messages[0].text,'This command is no longer available.');return true;
  });
  assert.equal((await check()).phase,'Running');
  for (const [name,options,expected] of [
    ['daily_streak set',{days:17},'17 days. Unpaused'],
    ['daily_streak pause',{},'17 days. Paused'],
    ['daily_streak unpause',{},'17 days. Unpaused'],
    ['levels set',{xp:100},'100 XP'],
    ['levels give',{xp:23},'123 XP'],
    ['levels view',{},'123 total XP'],
  ]) {
    const user=(await owner.client.server.session()).identityId;
    const definition=catalog.commands.find(c=>c.name===name);
    assert.ok(definition?.options.some(option=>option.name==='user' && option.kind==='user'));
    const requestId=newRequestId();
    await owner.client.bot.call({requestId,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
      invocation:{kind:'command',commandId:definition.commandId,arguments:JSON.stringify({user,...options})}});
    await until(async()=>(await owner.client.bot.status(requestId)).messages?.messages.some(m=>m.text.includes(expected)));
  }
  await page.getByRole('link',{name:'Profile',exact:true}).click();
  await page.getByLabel('Display name',{exact:true}).fill('Morsbot Directory');
  await page.getByLabel('Description',{exact:true}).fill('Saved from the bot control panel');
  await click('Save profile');
  await page.getByRole('status').filter({hasText:'Profile saved'}).waitFor();
  const published=await owner.client.identity.get(review.identityId);
  assert.equal(published.displayName,'Morsbot Directory');
  assert.equal(published.bio,'Saved from the bot control panel');
  assert.ok(published.appearance.displayNameStyle);
  const avatar=published.appearance.profilePicture.imageMediaID;
  await until(async()=>{
    await check();
    await owner.client.identity.get(review.identityId);
    try { await owner.client.file.download(avatar); return !!(await owner.client.file.content(avatar)).contentBase64; }
    catch(error){ if(![403,503].includes(error.status)) throw error;return false; }
  });
  await page.getByRole('link',{name:'Overview',exact:true}).click();
  const second=(await owner.client.community.create({requestId:newRequestId(),name:'Second community'})).scopeId;
  const secondChange=(revision,change)=>owner.client.invite.change({requestId:newRequestId(),scopeId:second,revision,change});
  await secondChange(1,{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:3600,maxUses:5,defaultDuration:1800,defaultUses:1,noExpiry:false,unlimited:false});
  const secondInvite=await secondChange(2,{kind:'create',duration:1800,maxUses:1,automatic:false});
  await click('Add community');
  await page.getByLabel('Community invite').fill(centralInviteUri(secondInvite.invite));
  await click('Join community');
  const pending=await until(async()=>(await owner.client.invite.pending({scopeId:second,after:0})).requests[0]);
  const duringReview=newRequestId();
  await owner.client.bot.call({requestId:duringReview,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
    invocation:{kind:'command',commandId:kill.commandId,arguments:'{}'}});
  await until(async()=>{
    const state=await check();
    const result=await owner.client.bot.status(duringReview);
    const reply=result.messages?.messages[0];
    if(reply) assert.equal(reply.text,'This command is no longer available.');
    assert.notEqual(state.phase,'Stopped','Morsbot stopped while another community was in review.');
    return !!reply;
  }).catch(async error=>{
    const state=await check();
    t.diagnostic(JSON.stringify({phase:state.phase,online:state.communities.map(c=>c.online),
      disabledCommands:state.controls.disabledCommands,
      logs:state.logs.slice(-8).map(({text,level,fields})=>({text,level,code:fields?.code}))}));
    throw error;
  });
  await secondChange(3,{kind:'decide',identityId:pending.identityId,deviceId:pending.deviceId,operationId:pending.operationId,approve:false});
  await click('Stop bot');
  await until(async()=>(await check()).phase==='Stopped');
  await click('Remove Invited community');
  await click('Remove community');
  await until(async()=>{
    const error=page.locator('#error');
    if(await error.isVisible()) assert.fail(await error.textContent());
    return !(await check()).communities.some(c=>c.id===scopeId);
  });
  const remaining=await owner.client.community.members({scopeId,after:''});
  assert.ok(!remaining.items.some(m=>m.identityId===review.identityId&&m.state==='active'));
});
