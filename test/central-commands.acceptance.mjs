import {removeStoppedFixtureAccount} from './central-fixture-cleanup.mjs';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import test from 'node:test';
import {centralInviteUri, newRequestId, slashCommands} from '@pulchra/standard-library';
import {ProcessCommands} from '../.build/modules/process-commands.js';
import {startBotHost, connectBotAccount, acceptInstallation} from '../desktop/central-account.mjs';
import {commandCatalog, pendingCommands} from '../desktop/central-commands.mjs';
import {isLogRecord} from '@pulchra/standard-library/logging';

import {requestBotAdmission, installationPermissions, consentToRequestedPermissions} from '../desktop/central-invitation.mjs';

const fixture = pathToFileURL(path.resolve(process.env.PULCHRA_ACCEPTANCE_FIXTURES) + path.sep);
const {centralServer} = await import(new URL('central-server-fixture.mjs', fixture));
const {testDirectory,onCleanup} = await import(new URL('test-workspace.mjs', fixture));

test('an offline Morsbot discovers and answers an approved operator command once', async t => {
  const manifest = new URL('../SDK_COMPATIBILITY.json', import.meta.resolve('@pulchra/standard-library/central/node'));
  const {serverSha256} = JSON.parse(await readFile(manifest, 'utf8'));
  const server = await centralServer(t, {path:process.env.PULCHRA_SERVER_BINARY, sha256:serverSha256});
  async function actor(username) {
    const directory = await testDirectory(t, 'morsbot-command-');
    const config = path.join(directory, 'host.json');
    await writeFile(config, JSON.stringify({bind:'127.0.0.1:0', data_dir:path.join(directory,'vault'),
      default_server_url:server.origin, allow_loopback_server_http:true, local_token_stdin:true}));
    const credentials = {username,passphrase:'Aa1!' + randomBytes(32).toString('hex')};
    const launch = () => startBotHost({binary:process.env.PULCHRA_V2_BINARY,config});
    let host = await launch();
    onCleanup(t, attempt => attempt(() => removeStoppedFixtureAccount(config,credentials)));
    onCleanup(t, attempt => attempt(() => host.stop()));
    const identity = await connectBotAccount(host.client, credentials);
    await host.client.identity.publish({username,displayName:username,listed:true});
    return {identity,config,credentials,get client(){return host.client;},stop:()=>host.stop(),async restart(){
      host = await launch(); await connectBotAccount(host.client,credentials);
    }};
  }
  const owner = await actor('operator'), bot = await actor('morsbot');
  const {scopeId} = await owner.client.community.create({requestId:newRequestId(),name:'Bot command test'});
  await owner.client.identity.get(bot.identity.identityId);
  await bot.client.identity.get(owner.identity.identityId);
  async function prekey(recipient,sender) {
    const requestId = newRequestId();
    const {prekeyId} = await recipient.client.prekey.publish({scopeId, requestId,
      senderDevice:sender.identity.deviceId,senderIdentity:sender.identity.identityId});
    return {requestId,prekeyId};
  }
  await owner.client.invite.change({requestId:newRequestId(),scopeId,revision:1,change:{kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:3600,maxUses:5,defaultDuration:1800,defaultUses:1,noExpiry:false,unlimited:false}});
  const issued = await owner.client.invite.change({requestId:newRequestId(),scopeId,revision:2,change:{kind:'create',duration:1800,maxUses:1,automatic:true}});
  const request = await requestBotAdmission(bot.client,centralInviteUri(issued.invite),newRequestId());
  const review = (await owner.client.invite.pending({scopeId,after:0})).requests[0];
  assert.equal(review.botPermissions,installationPermissions);
  assert.equal(review.identityId,bot.identity.identityId);
  const decision = {kind:'decide',identityId:review.identityId,deviceId:review.deviceId,operationId:review.operationId,approve:true};
  await assert.rejects(owner.client.invite.change({requestId:newRequestId(),scopeId,revision:3,change:decision}));
  await owner.client.invite.change({requestId:newRequestId(),scopeId,revision:3,change:{...decision,botPermissions:review.botPermissions}});
  const inspect = {scopeId,botIdentity:bot.identity.identityId};
  const approved = await bot.client.bot.inspect(inspect);
  // Approval activates the exact permissions requested by the joining bot.
  assert.equal(approved.active,true);
  await assert.rejects(acceptInstallation(bot.client,{...inspect,requestId:newRequestId(),approved:{...approved,permissions:1}}), /proposal changed/);
  await consentToRequestedPermissions(bot.client,scopeId,bot.identity.identityId,newRequestId());
  await bot.client.invite.refresh(request.requestId);
  await owner.client.message.sync(scopeId);
  await owner.client.history.refresh({scopeId,produce:true});
  assert.equal((await bot.client.invite.refresh(request.requestId)).keyStatus,'ready');
  await owner.client.message.sync(scopeId); await bot.client.message.sync(scopeId);
  const catalogKey = await prekey(owner,bot);
  const handlers = slashCommands(new ProcessCommands(),{module:'morsbot'});
  const commands = commandCatalog(handlers);
  await bot.client.bot.catalog({requestId:newRequestId(),scopeId,revision:(await bot.client.bot.inspect(inspect)).revision,keyEpoch:1,installationId:approved.installationId,
    catalogRevision:0,commands,recipients:[{identityId:owner.identity.identityId,deviceId:owner.identity.deviceId,prekeyId:catalogKey.prekeyId}]});
  const catalog = await owner.client.bot.openCatalog({...inspect,keyRequestId:catalogKey.requestId});
  const restart = catalog.commands.find(command => command.name === 'morsbot restart');
  assert.equal(restart.permissions,2**39);
  const upgradeKey=await prekey(owner,bot);
  await prekey(bot,owner);
  await bot.stop();
  const requestId = newRequestId();
  await owner.client.bot.call({requestId,sourceScopeId:scopeId,botIdentity:bot.identity.identityId,entities:[],
    invocation:{kind:'command',commandId:restart.commandId,arguments:'{}'}});
  await assert.rejects(owner.client.bot.pending({scopeId,after:''}),error=>error.status===403);
  const faultDirectory=await testDirectory(t,'command-reconnect-');
  const fault=path.join(faultDirectory,'transient.mjs');
  await writeFile(fault,`const nativeFetch=globalThis.fetch;let unavailable=5;
    globalThis.fetch=(url,options)=>{
      const route=new URL(url).pathname;
      if(route==='/v1/bots/calls/pending' && unavailable-->0)return Promise.resolve(new Response('',{status:503}));
      if(route==='/v1/signals/publish' && JSON.parse(options.body).active===false)return Promise.resolve(new Response('',{status:503}));
      return nativeFetch(url,options);
    };`);
  const worker = spawn(process.execPath,['--import',pathToFileURL(fault).href,fileURLToPath(new URL('../desktop/central-worker.mjs',import.meta.url))],
    {stdio:['pipe','ignore','pipe'],windowsHide:true,timeout:45000});
  const exited = once(worker,'exit');
  let diagnostic = '';
  worker.stderr.on('data',chunk=>{diagnostic += chunk;});
  worker.stdin.end(JSON.stringify({binary:process.env.PULCHRA_V2_BINARY,config:bot.config,account:bot.credentials,scopeIds:[scopeId]}));
  assert.deepEqual(await exited,[75,null],diagnostic);
  const records=diagnostic.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  assert.ok(records.every(isLogRecord),'All retry and shutdown diagnostics must be valid structured logs');
  assert.ok(records.some(row=>row.text==='Command stream interrupted; reconnecting automatically'));
  assert.ok(records.some(row=>row.text==='Presence will expire on the server' && row.communityId===null));
  const upgraded=await owner.client.bot.openCatalog({...inspect,keyRequestId:upgradeKey.requestId});
  assert.equal(upgraded.catalogRevision,'2');
  assert.ok(upgraded.commands.some(c=>c.name==='levels view'));
  await bot.restart();
  assert.deepEqual(await Array.fromAsync(pendingCommands(bot.client,scopeId)),[]);
  const reply = await owner.client.bot.status(requestId);
  assert.equal(reply.messages.messages.length,1);
  assert.match(reply.messages.messages[0].text,/Restarting Morsbot/);
});
