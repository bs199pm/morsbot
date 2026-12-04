import {removeStoppedFixtureAccount} from './central-fixture-cleanup.mjs';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {startBotHost, connectBotAccount} from '../desktop/central-account.mjs';
import {publishSavedProfile} from '../desktop/profile.mjs';

// The shared release fixture owns a disposable database, blob store and server.
// Its directory is supplied by the integration runner, never by the installed bot.
import {pathToFileURL} from 'node:url';
const fixture = pathToFileURL(path.resolve(process.env.PULCHRA_ACCEPTANCE_FIXTURES) + path.sep);
const {centralServer} = await import(new URL('central-server-fixture.mjs', fixture));
const {testDirectory,onCleanup} = await import(new URL('test-workspace.mjs', fixture));

test('Morsbot enrolls once and reconnects with its own host identity', async t => {
  const compatibility = new URL('../SDK_COMPATIBILITY.json', import.meta.resolve('@pulchra/standard-library/central/node'));
  const {serverSha256} = JSON.parse(await readFile(compatibility, 'utf8'));
  const server = await centralServer(t, {path: process.env.PULCHRA_SERVER_BINARY, sha256: serverSha256});
  const directory = await testDirectory(t, 'morsbot-account-');
  const config = path.join(directory, 'host.json');
  await writeFile(config, JSON.stringify({bind:'127.0.0.1:0', data_dir:path.join(directory, 'vault'),
    default_server_url:server.origin, allow_loopback_server_http:true, local_token_stdin:true,media_tools_dir:process.env.PULCHRA_MEDIA_TOOLS}));
  const launch = () => startBotHost({binary:process.env.PULCHRA_V2_BINARY, config});
  const credentials = {username:'morsbot', passphrase:'Aa1!' + randomBytes(32).toString('hex')};
  onCleanup(t,attempt=>attempt(()=>removeStoppedFixtureAccount(config,credentials)));
  let host = await launch();
  try {
    const first = await connectBotAccount(host.client, credentials);
    assert.match(first.identityId, /^pid_[a-z2-7]{52}$/);
    await host.stop();
    host = await launch();
    await assert.rejects(connectBotAccount(host.client, {...credentials, passphrase:'incorrect-password'}));
    const second = await connectBotAccount(host.client, credentials);
    assert.equal(second.identityId, first.identityId);
    assert.equal(second.deviceId, first.deviceId);
    const profile={displayName:'Morsbot Directory',description:'Published by its operator',styleCode:'',
      avatarData:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZaUAAAAASUVORK5CYII='};
    await writeFile(path.join(directory,'profile.json'),JSON.stringify(profile));
    await publishSavedProfile(host.client,directory,second.identityId,credentials.username);
    const published=await host.client.profile.getPublic();
    assert.equal(published.listed,true);
    assert.equal(published.bio,profile.description);
    const avatar=published.appearance.profilePicture.imageMediaID;
    assert.match(avatar,/^blob_[a-z2-7]{52}$/);
    await publishSavedProfile(host.client,directory,second.identityId,credentials.username);
    assert.equal((await host.client.profile.getPublic()).revision,published.revision);
    const readerConfig=path.join(directory,'reader.json');
    await writeFile(readerConfig,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(directory,'reader-vault'),
      default_server_url:server.origin,allow_loopback_server_http:true,local_token_stdin:true}));
    const readerCredentials={username:'reader',passphrase:'Aa1!'+randomBytes(32).toString('hex')};
    onCleanup(t,attempt=>attempt(()=>removeStoppedFixtureAccount(readerConfig,readerCredentials)));
    const reader=await startBotHost({binary:process.env.PULCHRA_V2_BINARY,config:readerConfig});
    onCleanup(t,attempt=>attempt(()=>reader.stop()));
    const original=(await host.client.file.content(avatar)).contentBase64;
    await host.stop();
    const worker=fork(new URL('../desktop/central-worker.mjs',import.meta.url),[],{stdio:['pipe','ignore','pipe','ipc'],
      env:{...process.env,MORSBOT_CONFIG_ROOT:directory,MORSBOT_DATA_ROOT:directory},windowsHide:true});
    const stopped=once(worker,'exit');
    let diagnostic='';
    worker.stderr.on('data',chunk=>{diagnostic+=chunk;});
    worker.stdin.end(JSON.stringify({binary:process.env.PULCHRA_V2_BINARY,config,account:credentials,scopeIds:[]}));
    try {
      await connectBotAccount(reader.client,readerCredentials);
      const page=await reader.client.profile.search({q:'morsbot',after:'',limit:2});
      const row=page.items.find(p=>p.identityId===second.identityId);
      assert.equal(row?.displayName,profile.displayName);
      assert.equal(row.bio,profile.description);
      let opened;
      for(let attempt=0;attempt<25;attempt++){
        await reader.client.identity.get(second.identityId);
        try { await reader.client.file.download(avatar); opened=await reader.client.file.content(avatar); break; }
        catch(error){ if(![403,503].includes(error.status)) throw error; }
        await delay(150);
      }
      assert.equal(opened?.contentBase64,original,diagnostic);
    } finally {if(worker.connected)worker.send({type:'stop'});await stopped;}
  } finally {
    await host.stop();
  }
});
import {centralInviteUri,newRequestId} from '@pulchra/standard-library';
import {requestBotAdmission,checkBotAdmission} from '../desktop/central-invitation.mjs';

test('a member opens the community-wide channel after its creating bot exits',async t=>{
  const compatibility=new URL('../SDK_COMPATIBILITY.json',import.meta.resolve('@pulchra/standard-library/central/node'));
  const {serverSha256}=JSON.parse(await readFile(compatibility,'utf8'));
  const server=await centralServer(t,{path:process.env.PULCHRA_SERVER_BINARY,sha256:serverSha256});
  const directory=await testDirectory(t,'morsbot-channel-creation-');
  async function endpoint(username){
    const config=path.join(directory,username+'.json');
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(directory,username),
      default_server_url:server.origin,allow_loopback_server_http:true,local_token_stdin:true}));
    const credentials={username,passphrase:'Aa1!'+randomBytes(32).toString('hex')};
    onCleanup(t,attempt=>attempt(()=>removeStoppedFixtureAccount(config,credentials)));
    const host=await startBotHost({binary:process.env.PULCHRA_V2_BINARY,config});
    onCleanup(t,attempt=>attempt(()=>host.stop()));
    const identity=await connectBotAccount(host.client,credentials);
    return {host,client:host.client,identity};
  }
  const owner=await endpoint('operator'), bot=await endpoint('morsbot');
  const {scopeId}=await owner.client.community.create({requestId:newRequestId(),name:'Key distribution'});
  const change=(revision,change)=>owner.client.invite.change({requestId:newRequestId(),scopeId,revision,change});
  await change(1,{kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:3600,maxUses:5,defaultDuration:1800,defaultUses:1,noExpiry:false,unlimited:false});
  const {invite}=await change(2,{kind:'create',duration:1800,maxUses:1,automatic:true});
  const join=await requestBotAdmission(bot.client,centralInviteUri(invite),newRequestId());
  const {requests:[review]}=await owner.client.invite.pending({scopeId,after:0});
  await owner.client.message.sync(scopeId);
  await change(Number((await owner.client.invite.policy(scopeId)).revision),{kind:'decide',identityId:review.identityId,deviceId:review.deviceId,operationId:review.operationId,approve:true,botPermissions:review.botPermissions});
  const signal=AbortSignal.timeout(30000);
  while(await checkBotAdmission(bot.client,join,bot.identity.identityId,signal)!=='active'){
    await owner.client.history.refresh({scopeId,produce:true});
    await delay(150,undefined,{signal});
  }
  await bot.client.message.sync(scopeId,{catchUp:true});
  const create=async(client,name,restricted)=>client.channel.create({requestId:newRequestId(),parentScopeId:scopeId,
    parentRevision:Number((await client.community.ownership(scopeId)).revision),name,description:'Created by Morsbot',private:restricted,nsfw:false,anonymous:false});
  const restricted=await create(owner.client,'Private',true);
  const botCatalog=await bot.client.channel.list({parentScopeId:scopeId,after:0});
  assert.equal(botCatalog.channels.some(row=>row.scopeId===restricted.scopeId),false);
  const room=await create(bot.client,'Everyone',false);
  await bot.host.stop();
  const {channels}=await owner.client.channel.list({parentScopeId:scopeId,after:0});
  assert.equal(channels.find(row=>row.scopeId===room.scopeId)?.name,'Everyone');
  assert.equal(channels.find(row=>row.scopeId===restricted.scopeId)?.name,'Private');
});
