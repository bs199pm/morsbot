import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {writeFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import path from 'node:path';
import {startBotHost,connectBotAccount} from '../desktop/central-account.mjs';
import {botLaunchSettings} from '../desktop/central-launch.mjs';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,startOwner} from './central-desktop-fixture.mjs';

test('managed bot role is displayed in its enforced hierarchy',{timeout:240000},async t=>{
 const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
 const browserPort=socket.address().port;await new Promise(resolve=>socket.close(resolve));
 const {owner,ownerCredentials,scopeId,directory,click,page,review,desktop}=await joinedDesktop(t,{preexistingChannel:true,startOwner,browserOrigins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort]});
 await click('Stop bot');await page.getByRole('button',{name:'Start bot',exact:true}).waitFor();
 const settings=await botLaunchSettings({directory:path.join(desktop,'account'),binary:process.env.PULCHRA_V2_BINARY,config:path.join(directory,'bot.json'),scopeIds:[]});
 const bot=await startBotHost({binary:process.env.PULCHRA_V2_BINARY,config:path.join(directory,'bot.json')});
 try{
  await connectBotAccount(bot.client,settings.account);
  const clients=[owner.client,bot.client];
  const catalog=async client=>{await client.message.sync(scopeId,{catchUp:true});return client.roles.list(scopeId);};
  const change=async(client,change)=>{const current=await catalog(client);return client.roles.change({scopeId,requestId:newRequestId(),revision:Number(current.revision),change});};
  const managed='bot:'+review.identityId,high='role_'+'d'.repeat(51)+'a',low='role_'+'e'.repeat(51)+'a',created='role_'+'f'.repeat(51)+'a';
  const put=(roleId,position,name,roleRevision=0)=>({kind:'put',roleId,roleRevision,position,permissions:3,name});
  const reorder=async(ids)=>{const current=await catalog(owner.client);return change(owner.client,{kind:'reorder',roles:ids.map(roleId=>({roleId,roleRevision:current.roles[roleId].revision}))});};
  const initial=await catalog(bot.client);assert.equal(initial.roles[managed].position,4294967294);
  await assert.rejects(()=>change(bot.client,put(high,4294967294,'Too high')),e=>e.status===403);
  await assert.rejects(()=>change(bot.client,{kind:'protected',roleKind:5,roleRevision:0,position:4294967295,permissions:initial.roles['protected:5'].permissions,name:'Not owner'}),e=>e.status===403);
  await change(bot.client,put(low,100,'Lower'));
  await change(owner.client,put(high,200,'Higher'));
  await reorder(['protected:1',managed,low,high]);
  assert.equal((await bot.client.channel.capabilities(scopeId)).highestRolePosition,100);
  for(const action of [put(low,200,'Forbidden edit',2),{kind:'delete',roleId:low,roleRevision:2},{kind:'assign',roleId:low,roleRevision:2,identityId:review.identityId}]){
   await assert.rejects(()=>change(bot.client,action),e=>e.status===403);
  }
  await assert.rejects(()=>change(bot.client,{kind:'reorder',roles:[{roleId:managed,roleRevision:2},{roleId:low,roleRevision:2}]}),e=>e.status===403);
  await change(bot.client,put(created,50,'Allowed below bot'));
  let everyone=(await catalog(bot.client)).roles['protected:1'];
  await change(bot.client,{kind:'protected',roleKind:1,roleRevision:everyone.revision,position:everyone.position,permissions:3,name:'Everyone'});
  await reorder([managed,'protected:1']);
  everyone=(await catalog(bot.client)).roles['protected:1'];
  await assert.rejects(()=>change(bot.client,{kind:'protected',roleKind:1,roleRevision:everyone.revision,position:everyone.position,permissions:3,name:'Too high'}),e=>e.status===403);
  await reorder(['protected:1',created,low,high,managed]);
  for(const roleId of [created,low,high]){const row=(await catalog(owner.client)).roles[roleId];await change(owner.client,{kind:'delete',roleId,roleRevision:row.revision});}
  for(const client of clients){const final=await catalog(client);assert.equal(final.roles[managed].position,4294967294);assert.equal(final.roles['protected:1'].position,0);}
  t.diagnostic('Real bot denied at/above its moved role; lower creation and Everyone edits succeeded; Owner and managed self-promotion denied.');
 }finally{await bot.stop();}
 await owner.client.account.lock();
 const fixture=path.join(directory,'role-hierarchy.json');
 await writeFile(fixture,JSON.stringify({browserPort,scopeId,hostOrigin:owner.endpoint,token:owner.token,username:ownerCredentials.username,password:ownerCredentials.passphrase}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 try{
  const result=await promisify(execFile)(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/community-role-hierarchy.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{cwd:path.dirname(process.env.PULCHRA_ACCEPTANCE_FIXTURES),windowsHide:true,timeout:170000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
  t.diagnostic(result.stdout.slice(-1000));assert.match(result.stdout,/1 passed|1 successful/i);
 }catch(error){t.diagnostic(String(error.stdout??'').slice(-2000));t.diagnostic(String(error.stderr??'').slice(-3500));throw Error('Rendered role hierarchy failed.');}
});
