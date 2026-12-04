import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {joinedDesktop,availableCatalog} from './central-desktop-fixture.mjs';
import {cardDriver} from './central-command-driver.mjs';
import {permissionMask,newRequestId} from '@pulchra/standard-library';
const textTree=node=>[node.text??'',...(node.children??[]).map(textTree)].join(' ');

test('Moderation sync saves all 19 configured definitions without opening templates and repeats',{timeout:240000},async t=>{
 const setup=JSON.parse(await readFile(process.env.MORSBOT_MODERATION_SETUP??new URL('../modules/community-builder/setup.json',import.meta.url),'utf8'));
 const moderation=setup.moderation;
 assert.equal(moderation.defaultPunishments.length+moderation.reportTypes.length,19);
 const {desktop,owner,scopeId,channel,catalog,review,addMember,click,page}=await joinedDesktop(t,{beforeCatalog:availableCatalog,observeRequest:(method,url)=>status=>{if(url.includes('punishment-template')||status>=400)t.diagnostic(method+' '+url.split('?')[0].replace(/(?:scope_|pid_|op_)[a-z2-7]+/g,'[id]')+' '+status);}});
 process.stdout.write('Joined Morsbot with durable device destinations.\n');
 const revision=async()=>Number((await owner.client.community.ownership(scopeId)).revision);
 const roleId='role_'+'b'.repeat(51)+'a';
 const change=async action=>owner.client.roles.change({requestId:newRequestId(),scopeId,revision:await revision(),change:action});
 await change({kind:'put',roleId,roleRevision:0,position:100,permissions:3+2**33,name:'Template moderators'});
 const assign=async(member,kind='assign')=>{
  await owner.client.message.sync(scopeId,{catchUp:true});
  const roles=await owner.client.roles.list(scopeId);
  return change({kind,roleId,roleRevision:roles.roles[roleId].revision,identityId:member.identity.identityId});
 };
 const offline=await addMember('offline_reader',{approvedJoin:true});
 await assign(offline);await offline.client.message.sync(scopeId,{catchUp:true});await offline.stop();process.stdout.write('Authorized moderator host stopped before sync.\n');
 const directory=path.join(desktop,'config','community-builder');await mkdir(directory,{recursive:true});
 await writeFile(path.join(directory,'setup.json'),JSON.stringify({moderation}));
 const driver=cardDriver(owner.client,channel.scopeId,review,catalog),card=await driver.command('community');
 const run=async()=>{const finish=await driver.beginPress(card.scopeId,card.messages.messages[0].operationId,'moderation');return textTree(JSON.parse(await finish(720)));};
 assert.doesNotMatch(await run(),/Stopped\./);process.stdout.write('First 19-item sync finished.\n');
 const verify=async(client=owner.client)=>{
  const defaults=await client.punishmentTemplates.read(scopeId),offences=await owner.client.offences.read(scopeId);
  for(const [wanted,actual] of [[moderation.defaultPunishments,defaults.items],[moderation.reportTypes,offences.items]]){
   assert.equal(actual.length,wanted.length);
   assert.ok(actual.every(row=>row.version===1),'A repeat sync must not create extra versions');
   for(const spec of wanted){
    const row=actual.find(row=>row.name===spec.name);assert.ok(row,spec.name);assert.equal(row.enabled,spec.enabled??false);assert.equal(row.description,spec.description??'');
    if(spec.action){
     const action=spec.action;
     assert.deepEqual(row.action,action.kind==='restriction'?{kind:'restriction',denied:permissionMask(action.deniedPermissions),duration_seconds:String(action.durationSeconds),channel:null}:{kind:action.kind});
     assert.equal(row.publicReason,spec.publicReason??'');assert.equal(row.privateGuidance,spec.privateGuidance??'');
    }else{assert.deepEqual([...row.targets].sort(),[...spec.targets].sort());assert.equal(row.defaultTemplate??null,null);}
   }
  }
  return {defaults,offences};
 };
 assert.doesNotMatch(await run(),/Stopped\./);
 await click('Stop bot');await page.getByRole('button',{name:'Start bot',exact:true}).waitFor();
 const first=await verify();process.stdout.write('Owner decrypted all definitions with Morsbot stopped.\n');
 await offline.restart();await offline.client.message.sync(scopeId,{catchUp:true});
 assert.deepEqual((await offline.client.punishmentTemplates.read(scopeId)).items,first.defaults.items);
 const later=await addMember('later_reader',{approvedJoin:true});await later.client.message.sync(scopeId,{catchUp:true});
 await assert.rejects(()=>later.client.punishmentTemplates.read(scopeId),error=>error.status===403);
 await assign(later);await later.client.message.sync(scopeId,{catchUp:true});
 assert.deepEqual((await later.client.punishmentTemplates.read(scopeId)).items,first.defaults.items);
 await assign(later,'unassign');
 await assert.rejects(()=>later.client.punishmentTemplates.read(scopeId),error=>error.status===403);
 t.diagnostic('All 19 definitions synced twice with a moderator host stopped. Owner and returning moderator decrypted after Morsbot stopped; a later moderator received existing keys; revoked access was denied.');
});
