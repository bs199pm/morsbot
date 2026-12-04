import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {newRequestId} from '@pulchra/standard-library';
import {startBotHost,connectBotAccount} from '../desktop/central-account.mjs';
import {removeFixtureAccount} from './central-fixture-cleanup.mjs';
const fixtures=path.resolve(process.env.PULCHRA_ACCEPTANCE_FIXTURES??'../frontend/acceptance');
const {pathToFileURL}=await import('node:url');
const {centralServer}=await import(pathToFileURL(path.join(fixtures,'central-server-fixture.mjs')));
const {testDirectory,onCleanup}=await import(pathToFileURL(path.join(fixtures,'test-workspace.mjs')));

test('normal user retrieves the approved community key after both hosts restart, with approver offline', {timeout:120000},async t=>{
  const pins=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',import.meta.resolve('@pulchra/standard-library/central/node'))));
  let corruptPackage=false;
  const server=await centralServer(t,{path:process.env.PULCHRA_SERVER_BINARY,sha256:pins.serverSha256},{fault:frame=>{
    if(corruptPackage&&frame.direction==='response'&&frame.path.endsWith('/key-package')&&frame.status===200){
      const value=JSON.parse(frame.body);value.mlDsa65=(value.mlDsa65[0]==='A'?'B':'A')+value.mlDsa65.slice(1);
      return Buffer.from(JSON.stringify(value));
    }
  }});
  const directory=await testDirectory(t,'durable-user-admission-');
  async function actor(username){
    const config=path.join(directory,username+'.json');
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(directory,username),default_server_url:server.origin,allow_loopback_server_http:true,local_token_stdin:true}));
    const credentials={username,passphrase:'Aa1!'+randomBytes(32).toString('hex')};
    const actor={host:null,stopped:false};
    actor.restart=async()=>{if(!actor.stopped)await actor.host.stop();actor.host=await startBotHost({binary:process.env.PULCHRA_V2_BINARY,config});actor.stopped=false;await connectBotAccount(actor.host.client,credentials);};
    actor.stop=async()=>{await actor.host.stop();actor.stopped=true;};
    onCleanup(t,attempt=>attempt(async()=>{if(!actor.host)return;if(actor.stopped)await actor.restart();try{await removeFixtureAccount(actor.host.client,credentials);}finally{await actor.host.stop();}}));
    actor.host=await startBotHost({binary:process.env.PULCHRA_V2_BINARY,config});
    await connectBotAccount(actor.host.client,credentials);return actor;
  }
  const owner=await actor('owner'),member=await actor('member');
  const a=owner.host.client;
  const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Durable normal join'});
  async function change(change){await a.message.sync(scopeId);return a.invite.change({requestId:newRequestId(),scopeId,revision:Number((await a.invite.policy(scopeId)).revision),change});}
  const {invite}=await change({kind:'create',duration:1800,maxUses:1,automatic:false});
  const requestId=newRequestId();
  await member.host.client.invite.change({requestId,scopeId,revision:0,change:{kind:'redeem',serverUrl:invite.serverUrl,networkId:invite.networkId,token:invite.token,previewCapability:invite.previewCapability}});
  await member.stop();
  const review=(await a.invite.pending({scopeId,after:0})).requests[0];
  await change({kind:'decide',identityId:review.identityId,deviceId:review.deviceId,operationId:review.operationId,approve:true});
  await owner.stop();
  await server.restart();
  await member.restart();
  const b=member.host.client;
  corruptPackage=true;
  await assert.rejects(b.invite.refresh(requestId),error=>error.status===403);
  assert.equal((await b.invite.status(requestId)).keyStatus,'pending_client_grant');
  corruptPackage=false;
  assert.equal((await b.invite.refresh(requestId)).keyStatus,'ready');
  assert.equal((await b.community.get(scopeId)).name,'Durable normal join');
  await b.message.sync(scopeId);
  await b.message.send({requestId:newRequestId(),scopeId,text:'Joined without the approving host'});
  await member.restart();
  assert.equal((await member.host.client.invite.refresh(requestId)).keyStatus,'ready');
  assert.equal((await member.host.client.community.get(scopeId)).name,'Durable normal join');
});
