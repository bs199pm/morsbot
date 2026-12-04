import {cardDriver} from './central-command-driver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {permissionMask} from '@pulchra/standard-library/commands';
import {joinedDesktop,availableCatalog,until} from './central-desktop-fixture.mjs';
import {openCard} from '../desktop/central-cards.mjs';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import path from 'node:path';

test('enabled Trials and Stats use central community channels',async t=>{
  const {desktop,owner,scopeId:root,channel,review,catalog,addMember,click,check}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const client=owner.client, scopeId=channel.scopeId, roleId='role_'+'c'.repeat(51)+'a';
  const revision=async()=>{await client.message.sync(root,{catchUp:true});return Number((await client.community.ownership(root)).revision);};
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',roleId,roleRevision:0,position:30,
    name:'Bot moderators',permissions:Number(permissionMask(['manageChannels','manageChannelOverrides','warnMembers','restrictMembers','shareMedia']))}});
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'assign',roleId,roleRevision:1,identityId:review.identityId}});
  const groupId='cg_'+newRequestId();
  await client.groups.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',group:{id:groupId,name:'Activities',description:'',position:0}}});
  const member=await addMember('participant');
  const {command,press}=cardDriver(client,scopeId,review,catalog);
  for(const name of ['trial','stats']){
    const opened=await command(name);
    const tree=await press(opened.scopeId,opened.messages.messages[0].operationId,'save',{enabled:true,category_choice:'0',choice:'0',...(name==='trial'?{verdict_minutes:1}:{})});
    assert.match(tree,name==='trial'?/Settings saved/:/Saved. Stats channels/);
  }
  const complaint=await command('trial complain',{accused:member.identity.identityId,description:'A fixture complaint.'});
  assert.match(complaint.messages.messages[0].text,/submitted for review/);
  await client.message.sync(scopeId,{catchUp:true});
  const post=(await client.message.read(scopeId)).messages.find(m=>m.authorIdentity===review.identityId && openCard(m.text).buttons.some(b=>b.arguments.step==='approve'));
  assert.ok(post,'review card in selected channel');
  assert.match(await press(scopeId,post.operationId,'approve',{}),/approved/);
  t.diagnostic('Owner approved a real complaint and the bot opened its trial channel.');
  for(const name of ['daily_streak','clean_streaks']){
    const opened=await command(name);
    assert.match(await press(opened.scopeId,opened.messages.messages[0].operationId,'save',{enabled:true,choice:'0'}),/Saved/);
  }
  const clean=await command('clean_streaks manage'),cleanArgs=[clean.scopeId,clean.messages.messages[0].operationId];
  await press(...cleanArgs,'new');
  assert.match(await press(...cleanArgs,'create',{name:'Walk daily',public:true}),/Walk daily/);
  await client.message.send({requestId:newRequestId(),scopeId,text:'Activity for the daily award'});
  const moduleRoot=path.join(desktop,'account','modules');
  const [community]=await readdir(path.join(moduleRoot,'stats'));
  const file=name=>path.join(moduleRoot,name,community,'state.json');
  const read=async name=>JSON.parse(await readFile(file(name),'utf8'));
  await until(async()=>Object.keys((await read('stats')).messages).length && Object.keys((await read('daily-streak')).members).length);
  await click('Stop bot');
  await until(async()=>(await check()).phase==='Stopped');
  // Age only calendar data in this stopped disposable bot. Wall clocks, membership,
  // credentials, messages, delivery receipts and channel authority remain real.
  const day=86400000;
  for(const name of ['stats','daily-streak','clean-streak']){
    const state=await read(name);
    if(name==='stats')state.day--;
    if(name==='daily-streak'){
      state.day-=2;
      for(const member of Object.values(state.members))member.active=[state.day];
    }
    if(name==='clean-streak')Object.values(state.streaks)[0].startedAt-=7*day;
    await writeFile(file(name),JSON.stringify(state));
  }
  await click('Start bot');
  await until(async()=>(await check()).communities.some(c=>c.id===root && c.online),360);
  let rows=[];
  const children=await until(async()=>{
    rows=[];
    let after=0;
    for(;;){
      const page=await client.channel.list({parentScopeId:root,after});
      rows.push(...page.channels.filter(c=>c.scopeId!==scopeId));
      if(!page.hasMore)break;
      assert.ok(page.next>after,'Channel cursor must advance');
      after=page.next;
    }
    return rows.length===4 && rows;
  }).catch(async error=>{t.diagnostic(JSON.stringify({children:rows.length,worker:(await check()).logs.filter(l=>l.level==='warn'||l.level==='error').slice(-12).map(l=>l.text)}));throw error;});
  // The participant can inspect their effective rights before getting a channel content key.
  await until(async()=>{
    let readOnly=0;
    for(const row of children){
      const {permissions}=await member.client.channel.capabilities(row.scopeId);
      assert.ok(Number(permissions)&1);
      if(!(Number(permissions)&2))readOnly++;
    }
    return readOnly===3;
  });
  await until(async()=>{
    await client.message.sync(scopeId,{catchUp:true});
    const cards=(await client.message.read(scopeId)).messages.filter(m=>m.authorIdentity===review.identityId).map(m=>JSON.stringify(openCard(m.text).tree));
    return ['DAILY COMMUNITY AWARD','STREAK LOST','New Milestone','No punishment'].every(label=>cards.filter(c=>c.includes(label)).length===1);
  },300);
  const board=await command('leaderboard',{category:'top_yappers'});
  assert.match(board.messages.messages[0].text,/^pulchra\.bot-public-reply\.v1\n/);
  await client.message.sync(scopeId,{catchUp:true});
  assert.ok((await client.message.read(scopeId)).messages.some(m=>m.authorIdentity===review.identityId && JSON.stringify(openCard(m.text).tree).includes('1 win')));
});
