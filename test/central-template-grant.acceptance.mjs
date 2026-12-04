import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,availableCatalog} from './central-desktop-fixture.mjs';

test('a role grant delivers an existing private template',{timeout:90000},async t=>{
 const {owner,scopeId,addMember,click,page}=await joinedDesktop(t,{beforeCatalog:availableCatalog,
  observeRequest:(method,url)=>url.includes('punishment-template')?((status,response)=>{
   t.diagnostic(`${method} ${url.includes('?')?'template version':'template catalog or grant'} ${status}`);
   if(method==='GET'&&!url.includes('?')&&status===200){let body='';response.on('data',b=>body+=b);response.on('end',()=>{const p=JSON.parse(body);t.diagnostic(JSON.stringify({bytes:Buffer.byteLength(body),revision:p.revision,keyEpoch:p.keyEpoch,items:p.items?.map(i=>({version:i.version,delivered:i.deliveredTo?.length})),readers:p.readers?.length}));});}
  }):undefined});
 await click('Stop bot');await page.getByRole('button',{name:'Start bot',exact:true}).waitFor();
 const revision=async()=>Number((await owner.client.community.ownership(scopeId)).revision);
 const roleId='role_'+'b'.repeat(51)+'a';
 const change=async change=>owner.client.roles.change({requestId:newRequestId(),scopeId,revision:await revision(),change});
 await change({kind:'put',roleId,roleRevision:0,position:100,permissions:3+2**33,name:'Template moderators'});
 const existing=await addMember('existing_reader',{approvedJoin:true});
 await owner.client.message.sync(scopeId,{catchUp:true});
 await change({kind:'assign',roleId,roleRevision:(await owner.client.roles.list(scopeId)).roles[roleId].revision,identityId:existing.identity.identityId});
 const definition={id:'template_'+'c'.repeat(51)+'a',version:1,name:'Warning',description:'',enabled:true,action:{kind:'warning'},publicReason:'Warning',privateGuidance:'Moderators only'};
 await owner.client.punishmentTemplates.change({requestId:newRequestId(),scopeId,revision:await revision(),definition});
 assert.deepEqual((await owner.client.punishmentTemplates.read(scopeId)).items,[definition]);
 const member=await addMember('later_reader',{approvedJoin:true});
 await owner.client.message.sync(scopeId,{catchUp:true});
 const role=(await owner.client.roles.list(scopeId)).roles[roleId];
 await change({kind:'assign',roleId,roleRevision:role.revision,identityId:member.identity.identityId});
 await member.client.message.sync(scopeId,{catchUp:true});
 assert.deepEqual((await member.client.punishmentTemplates.read(scopeId)).items,[definition]);
});

