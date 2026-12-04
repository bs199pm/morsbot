import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {newRequestId,permissionMask} from '@pulchra/standard-library';
import {joinedDesktop,availableCatalog} from './central-desktop-fixture.mjs';
import {cardDriver} from './central-command-driver.mjs';
const rawId=text=>{
 const bytes=createHash('sha256').update(text).digest(),bits=[...bytes].map(n=>n.toString(2).padStart(8,'0')).join('');
 return {id:'role_'+bits.match(/.{1,5}/g).map(v=>'abcdefghijklmnopqrstuvwxyz234567'[parseInt(v.padEnd(5,'0'),2)]).join(''),raw:bytes.toString('base64')};
};
const textTree=node=>[node.text??'',...(node.children??[]).map(textTree)].join(' ');
test('full configured Permissions sync saves all 15 overrides and remains repeatable',{timeout:240000},async t=>{
 const source=process.env.MORSBOT_PERMISSION_SETUP??new URL('../modules/community-builder/setup.json',import.meta.url);
 const setup=JSON.parse(await readFile(source,'utf8'));
 const {desktop,owner,scopeId,channel,catalog,review}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
 const client=owner.client,revision=async()=>Number((await client.community.ownership(scopeId)).revision);
 const roles=new Map(),targets=[];
 for(const [i,role] of setup.roles.entries()){
  const id=rawId(role.name);roles.set(role.name,id);
  await client.roles.change({scopeId,requestId:newRequestId(),revision:await revision(),change:{kind:'put',roleId:id.id,roleRevision:0,position:i+100,permissions:Number(permissionMask(role.permissions??[])),name:role.name}});
 }
 let groupIndex=0,channelCount=0;
 for(const [name,category] of Object.entries(setup.categories)){
  let groupId=null;
  if(name!=='Uncategorized'){
   groupId='cg_'+newRequestId();await client.groups.change({scopeId,requestId:newRequestId(),revision:await revision(),change:{kind:'put',group:{id:groupId,name,description:'',position:groupIndex++}}});
  }
  for(const rule of category.permissions??[])targets.push({kind:'category',id:groupId,name,rule});
  for(const [name,settings] of Object.entries(category.channels??{})){
   const room=await client.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:await revision(),name,description:'',private:false,nsfw:false,anonymous:false,...(groupId?{groupId,position:channelCount}: {})});channelCount++;
   for(const rule of settings.permissions??[])targets.push({kind:'channel',id:room.scopeId,name,rule});
  }
 }
 assert.equal(targets.length,15);
 process.stdout.write(`Prepared ${setup.roles.length} roles, ${groupIndex} categories, ${channelCount} channels and ${targets.length} permission targets.\n`);
 const directory=path.join(desktop,'config','community-builder');await mkdir(directory,{recursive:true});
 await writeFile(path.join(directory,'setup.json'),JSON.stringify(setup));
 const driver=cardDriver(client,channel.scopeId,review,catalog),card=await driver.command('community');
 const run=async()=>{const finish=await driver.beginPress(card.scopeId,card.messages.messages[0].operationId,'permissions');return textTree(JSON.parse(await finish(720)));};
 const result=await run();assert.doesNotMatch(result,/Stopped\.|Permission denied/);
 const verify=async()=>{
  const groups=await client.groups.read(scopeId);
  for(const target of targets){
   const policies=target.kind==='category'?groups.policies[target.id]:(await client.channel.policy(target.id)).overwrites;
   const key=target.rule.role.toLowerCase()==='everyone'?'0:'+Buffer.alloc(32).toString('base64'):'1:'+roles.get(target.rule.role).raw;
   assert.deepEqual(policies?.[key],{allow:Number(permissionMask(target.rule.allow??[])),deny:Number(permissionMask(target.rule.deny??[]))},`${target.name}: ${target.rule.role}`);
  }
 };
 await verify();assert.doesNotMatch(await run(),/Stopped\.|Permission denied/);await verify();
 t.diagnostic('Verified all 15 stored overrides from the full setup, then reran the Permissions button successfully.');
});
