import {cardDriver} from './central-command-driver.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {permissionMask} from '@pulchra/standard-library/commands';
import {joinedDesktop,availableCatalog,until} from './central-desktop-fixture.mjs';
import {openCard} from '../desktop/central-cards.mjs';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import path from 'node:path';

test('a named reaction earns XP, active-member statistics and a daily streak',async t=>{
  const {desktop,owner,scopeId:root,channel,review,catalog,check}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const client=owner.client, scopeId=channel.scopeId, roleId='role_'+'c'.repeat(51)+'a';
  const revision=async()=>{await client.message.sync(root,{catchUp:true});return Number((await client.community.ownership(root)).revision);};
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',roleId,roleRevision:0,position:30,
    name:'Bot moderators',permissions:Number(permissionMask(['manageChannels','manageChannelOverrides','warnMembers','restrictMembers','shareMedia']))}});
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'assign',roleId,roleRevision:1,identityId:review.identityId}});
  const groupId='cg_'+newRequestId();
  await client.groups.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',group:{id:groupId,name:'Activities',description:'',position:0}}});
  const {command,press}=cardDriver(client,scopeId,review,catalog);
  await client.message.send({scopeId,requestId:newRequestId(),text:'React to this existing message'});
  await client.message.sync(scopeId,{catchUp:true});
  for(const name of ['levels','stats','daily_streak']){
    const card=await command(name);
    const tree=await press(card.scopeId,card.messages.messages[0].operationId,'save',
      {enabled:true,choice:'0',...(name==='stats'?{category_choice:'0'}:{}),...(name==='levels'?{message_xp:0,reaction_xp:2}:{})}).catch(async error=>{t.diagnostic(JSON.stringify({settings:name,logs:(await check()).logs.slice(-8).map(({text,fields})=>({text,fields}))}));throw error;});
    assert.match(tree,/Saved/i);
  }
  await client.message.sync(scopeId,{catchUp:true});
  const post=(await client.message.read(scopeId)).messages.find(item=>item.text==='React to this existing message');
  assert.ok(post,'existing channel message is readable');
  const {operationId}=post;
  await client.message.react({scopeId,operationId,requestId:newRequestId(),reaction:'\u2b50',revision:0,active:true});
  await client.message.sync(scopeId,{catchUp:true});
  const page=await client.message.reactions({scopeId,operationId,after:''});
  assert.ok(page.items[0].acceptedAtMs>0);
  const rootDir=path.join(desktop,'account','modules');
  const [community]=await readdir(path.join(rootDir,'levels'));
  const state=async name=>JSON.parse(await readFile(path.join(rootDir,name,community,'state.json'),'utf8'));
  await until(async()=>{
    const levels=await state('levels'),stats=await state('stats'),daily=await state('daily-streak');
    const [user]=Object.keys(levels.members);
    return user && levels.members[user].xp===2 && stats.active[user] && daily.members[user]?.active.length;
  });
  const rank=await command('levels view');
  assert.match(rank.messages.messages[0].text,/XP/i);
});
