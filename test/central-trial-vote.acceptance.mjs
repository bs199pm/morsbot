import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {permissionMask} from '@pulchra/standard-library/commands';
import path from 'node:path';
import {readFile,readdir} from 'node:fs/promises';
import {cardDriver} from './central-command-driver.mjs';
import {joinedDesktopWithPlayer,until} from './central-desktop-fixture.mjs';
import {openCard} from '../desktop/central-cards.mjs';

for(const choice of ['warning','mute_1d'])test('community trial records independent votes and delivers '+choice,async t=>{
  const {desktop,owner,channel,scopeId:root,review,catalog,addMember,player}=await joinedDesktopWithPlayer(t);
  const client=owner.client, scopeId=channel.scopeId, roleId='role_'+'c'.repeat(51)+'a';
  const revision=async()=>{await client.message.sync(root,{catchUp:true});return Number((await client.community.ownership(root)).revision);};
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',roleId,roleRevision:0,position:30,
    name:'Bot moderators',permissions:Number(permissionMask(['manageChannels','manageChannelOverrides' ,'viewReports','resolveReports','submitReports','viewPunishments','warnMembers','restrictMembers','shareMedia','sendMessages','manageOwnReactions','joinCalls']))}});
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'assign',roleId,roleRevision:1,identityId:review.identityId}});
  const groupId='cg_'+newRequestId();
  await client.groups.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',group:{id:groupId,name:'Activities',description:'',position:0}}});
  const member=await addMember('participant');
  const {command,press,beginPress}=cardDriver(client,scopeId,review,catalog);
  const opened=await command('trial'),manage=[opened.scopeId,opened.messages.messages[0].operationId];
  assert.match(await press(...manage,'save',{enabled:true,category_choice:'0',choice:'0'}),/Settings saved/);
  const complaint=await command('trial complain',{accused:member.identity.identityId,description:'A fixture complaint.'});
  assert.match(complaint.messages.messages[0].text,/submitted for review/);
  await client.message.sync(scopeId,{catchUp:true});
  const post=(await client.message.read(scopeId)).messages.find(m=>m.authorIdentity===review.identityId && openCard(m.text).buttons.some(b=>b.arguments.step==='approve'));
  assert.ok(post,'review card in selected channel');
  assert.match(await press(scopeId,post.operationId,'approve',{}),/approved/);
  const children=(await client.channel.list({parentScopeId:root,after:0})).channels.filter(c=>c.scopeId!==scopeId);
  assert.equal(children.length,1);
  const trialRoom=children[0].scopeId;
  await until(async()=>{
    const rooms=await player.client.channel.list({parentScopeId:root,after:0});
    return rooms.channels.some(row=>row.scopeId===trialRoom&&row.keyStatus!=='pending_client_grant');
  });
  await player.client.message.sync(root,{catchUp:true});
  const playerCatalog=(await player.client.bot.list({scopeId:trialRoom,after:''})).items.find(c=>c.botIdentity===review.identityId);
  assert.equal(playerCatalog?.status,'available','voter has the bot catalog in the trial room');
  const voter=cardDriver(player.client,trialRoom,review,playerCatalog);
  async function vote(choice){
    await player.client.message.sync(trialRoom,{catchUp:true});
    const card=(await player.client.message.read(trialRoom)).messages.find(m=>m.authorIdentity===review.identityId && openCard(m.text).buttons.some(b=>b.arguments.choice===choice));
    assert.ok(card,'signed vote card for '+choice);
    assert.match(await voter.press(trialRoom,card.operationId,b=>b.arguments.choice===choice),/1 voters/);
  }
  await vote('guilty');
  await press(...manage,'refresh');
  await press(...manage,'advance');
  await vote(choice);
  // Report preparation and subject notices use the enrolled clients' own keys.
  const subject=member.client;
  const decisionStarted=Date.now();
  const readDecisionUpdate=await beginPress(...manage,'advance');
  let prepared=0,ownerCases=0,subjectCases=0,lastPhase='preparing reviewers';
  await until(async()=>{
    lastPhase='preparing reviewers';
    prepared=Math.max(prepared,(await client.report.prepare(root)).prepared);
    lastPhase='reading reviewer cases';
    const reviews=await client.report.catalog({scopeId:root,after:'',limit:25});
    ownerCases=reviews.items.length;
    for(const review of reviews.items.filter(item=>item.directAction && item.canReview)){
      await client.report.status({reportId:review.reportId});
    }
    lastPhase='reading subject cases';
    const cases=await subject.report.catalog({scopeId:root,after:'',limit:25});
    subjectCases=cases.items.length;
    for(const row of cases.items.filter(i=>i.directAction)){
      const state=await subject.report.status({reportId:row.reportId});
      for(const packet of state.packets.filter(p=>p.section===4)){
        const notice=await subject.report.open({reportId:row.reportId,sequence:Number(packet.sequence)});
        if(!notice.text?.includes('Trial #1'))continue;
        assert.equal(notice.kind, choice==='warning'?'warning':'restrict');
        if(choice==='mute_1d'){
          assert.equal(notice.rule?.duration_seconds,'86400');
          const effectiveAt=Number(packet.expiresAtMs)-86400000;
          assert.ok(effectiveAt>=decisionStarted-1000 && effectiveAt<=Date.now(),'one-day expiry measured from server acceptance');
          const capabilities=await subject.channel.capabilities(trialRoom);
          assert.equal(BigInt(capabilities.permissions)&BigInt(permissionMask(['sendMessages'])),0n);
        }
        return true;
      }
    }
  },360).catch(async error=>{
    const dir=path.join(desktop,'account','modules','trials');
    const [community]=await readdir(dir);
    const state=JSON.parse(await readFile(path.join(dir,community,'state.json'),'utf8'));
    const trial=Object.values(state.cases)[0];
    throw new Error('Trial '+choice+' delivery: '+trial.stage+'; '+(trial.applicationError??trial.outcome)+'; '+lastPhase+'; prepared='+prepared+', reviewerCases='+ownerCases+', subjectCases='+subjectCases+'; '+error.message,{cause:error});
  });
  await readDecisionUpdate();
  t.diagnostic('The subject decrypted '+choice+' and the moderator received the updated decision card.');
});
