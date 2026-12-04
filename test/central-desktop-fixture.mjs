import {connectCentralHost} from '@pulchra/standard-library';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {removeFixtureAccount,removeStoppedFixtureAccount} from './central-fixture-cleanup.mjs';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {access, mkdir, readFile, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {centralInviteUri,newRequestId} from '@pulchra/standard-library';
import {createRequire} from 'node:module';
import {_electron as electron} from 'playwright-core';
import {startBotHost, connectBotAccount} from '../desktop/central-account.mjs';
import {botLaunchSettings} from '../desktop/central-launch.mjs';
import {installationPermissions} from '../desktop/central-invitation.mjs';

const fixtures=pathToFileURL(path.resolve(process.env.PULCHRA_ACCEPTANCE_FIXTURES)+path.sep);
const {centralServer}=await import(new URL('central-server-fixture.mjs',fixtures));
const {testDirectory,onCleanup}=await import(new URL('test-workspace.mjs',fixtures));
export async function until(probe,attempts=60) {
  for(let i=0;i<attempts;i++){const result=await probe();if(result)return result;await delay(250);}
  throw Error('Timed out waiting for community workflow.');
}

// Some host reads return 503 while another client holds the local store.
export async function untilRead(probe,attempts) {
  let unavailable=0;
  return until(async()=>{
    try {
      const result=await probe();
      unavailable=0;
      return result;
    } catch(error){
      if(error.status!==503 || ++unavailable>4)throw error;
      return false;
    }
  },attempts);
}

export async function joinedDesktop(t,{preexistingChannel=false,setupOwner,beforeInvite,beforeCatalog,beforeApproval,approveInBrowser,branding,restartPending=false,resumeApproved=false,deliveryDelayMs=0,installedServer=false,startOwner=startBotHost,browserOrigins=[],enableMedia=false,lan,observeRequest,serverArtifact,blobQuotaBytes}={}) {
  const metadata=new URL('../SDK_COMPATIBILITY.json',import.meta.resolve('@pulchra/standard-library/central/node'));
  const server=await centralServer(t,serverArtifact??{path:process.env.PULCHRA_SERVER_BINARY,sha256:JSON.parse(await readFile(metadata)).serverSha256},{enableMedia,lan,observeRequest,blobQuotaBytes});
  const directory=await testDirectory(t,'morsbot-desktop-join-');
  async function config(name){
    const location=path.join(directory,name+'.json');
    await writeFile(location,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(directory,name),default_server_url:server.origin,allow_loopback_server_http:!lan,...(server.ca?{server_ca_certificate:server.ca}:{}),local_token_stdin:true,...(name==='owner'?{browser_origins:browserOrigins}:{}),
      media_tools_dir:name==='bot' && process.env.MORSBOT_TEST_EXE ? undefined : process.env.PULCHRA_MEDIA_TOOLS}));
    return location;
  }
  const ownerConfig=await config('owner');
  let owner=await startOwner({binary:process.env.PULCHRA_V2_BINARY,config:ownerConfig});
  onCleanup(t,attempt=>attempt(()=>owner.stop()));
  const ownerCredentials={username:'operator',passphrase:'Aa1!'+randomBytes(32).toString('hex')};
  onCleanup(t,attempt=>attempt(()=>removeFixtureAccount(owner.client,ownerCredentials)));
  await connectBotAccount(owner.client,ownerCredentials);
  await setupOwner?.(owner.client,ownerCredentials,directory);
  const {scopeId}=await owner.client.community.create({requestId:newRequestId(),name:'Invited community'});
  const createChannel=async()=>owner.client.channel.create({requestId:newRequestId(),parentScopeId:scopeId,
    parentRevision:Number((await owner.client.community.ownership(scopeId)).revision),name:preexistingChannel?'general':'Bot commands',
    description:'Morsbot channel delivery',private:false,nsfw:false,anonymous:false});
  let channel=preexistingChannel?await createChannel():null;
  const initialRevision=Number((await owner.client.community.ownership(scopeId)).revision);
  const change=(revision,change)=>owner.client.invite.change({requestId:newRequestId(),scopeId,revision,change});
  await change(initialRevision,{kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:3600,maxUses:5,defaultDuration:1800,defaultUses:1,noExpiry:false,unlimited:false});
  const {invite}=await change(initialRevision+1,{kind:'create',duration:1800,maxUses:1,automatic:true});
  if(branding)await branding(owner.client,scopeId);
  const desktop=path.join(directory,'desktop');
  const managedRoot=path.join(desktop,'account','central-v2');
  const botConfig=installedServer?path.join(managedRoot,'host.json'):await config('bot');
  onCleanup(t,attempt=>attempt(async()=>{
    const saved=path.join(desktop,'account');
    try { await readFile(path.join(saved,'central-v2','credential.dpapi')); }
    catch(error){if(error.code==='ENOENT')return;throw error;}
    const settings=await botLaunchSettings({directory:saved,binary:process.env.PULCHRA_V2_BINARY,config:botConfig,scopeIds:[]});
    await removeStoppedFixtureAccount(botConfig,settings.account);
  }));
  await mkdir(path.join(desktop,'config'),{recursive:true});
  await writeFile(path.join(desktop,'config','global-controls.json'),JSON.stringify({disabledModules:beforeInvite ? [] : ['morsreply'],disabledCommands:[]}));
  const env={...process.env,MORSBOT_DESKTOP_DATA_ROOT:desktop,MORSBOT_HOST_CONFIG:botConfig};
  if(installedServer){
    env.LOCALAPPDATA=path.join(directory,'local');
    delete env.MORSBOT_HOST_CONFIG;
    delete env.PULCHRA_SERVER_URL;
    const installer=path.join(env.LOCALAPPDATA,'PulchraServer');
    await mkdir(installer,{recursive:true});
    await writeFile(path.join(installer,'Server address.txt'),server.origin);
    await mkdir(managedRoot,{recursive:true});
    await writeFile(botConfig,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(managedRoot,'vault'),local_token_stdin:true}));
  }
  delete env.ELECTRON_RUN_AS_NODE;
  // Installed acceptance must exercise the host shipped inside the package.
  const packaged=process.env.MORSBOT_TEST_EXE;
  if(packaged){delete env.PULCHRA_V2_BINARY;delete env.PULCHRA_MEDIA_TOOLS;}
  const openDesktop=()=>electron.launch({executablePath:packaged || createRequire(import.meta.url)('electron'),
    args:packaged ? [] : [fileURLToPath(new URL('../desktop/main.mjs',import.meta.url))],env});
  let app=await openDesktop();
  onCleanup(t,attempt=>attempt(()=>app.close()));
  let page=await app.firstWindow();
  page.setDefaultTimeout(15000);
  // The HTML buttons exist before the renderer attaches handlers and renders its first state.
  await page.waitForFunction(()=>Boolean(document.getElementById('data-path')?.textContent));
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  if(beforeInvite)await beforeInvite(app,page);
  await click('Add community');
  await page.getByLabel('Community invite').fill(centralInviteUri(invite));
  await click('Join community');
  const check=async()=>{const state=await page.evaluate(()=>window.morsbot.state());assert.notEqual(state.phase,'Error',JSON.stringify(state.logs.slice(-3)));return state;};
  const review=await until(async()=>{await check();return (await owner.client.invite.pending({scopeId,after:0})).requests[0];}).catch(async error=>{
    t.diagnostic(JSON.stringify((await check()).logs.slice(-4).map(row=>({text:row.text,code:row.fields.code}))));
    throw error;
  });
  assert.equal(review.botPermissions,installationPermissions);
  assert.equal(review.verified,true);
  await beforeApproval?.(addMember,review,scopeId,owner.client,{directory,owner});
  if(restartPending){
    const pendingRow=()=>page.locator('#community-list tr').filter({hasText:'Invited community'}).getByText('Awaiting approval',{exact:true});
    await pendingRow().waitFor();
    assert.equal(await page.locator('#community-list tr').filter({hasText:'Invited community'}).locator('.community-avatar').textContent(),'I');
    await click('Stop bot');
    await page.getByRole('button',{name:'Start bot',exact:true}).waitFor();
    assert.equal(await pendingRow().count(),1,'Stopping must retain the pending application');
    await app.close();
    app=await openDesktop();page=await app.firstWindow();page.setDefaultTimeout(15000);
    await pendingRow().waitFor();
    assert.equal(await page.locator('#community-list tr').filter({hasText:'Invited community'}).locator('.community-avatar').textContent(),'I');
    await click('Start bot');
  }
  if(resumeApproved){
    await click('Stop bot');
    await page.getByRole('button',{name:'Start bot',exact:true}).waitFor();
  }
  if(approveInBrowser){
    await approveInBrowser({directory,owner,ownerCredentials,scopeId,channel,check});
    // The production approval flow must finish admission without fixture-side
    // key delivery calls hiding a stalled join.
    await until(async()=>(await check()).communities.some(c=>c.id===scopeId&&c.online));
  }else{
    await owner.client.message.sync(scopeId);
    const policy=await owner.client.invite.policy(scopeId);
    await change(Number(policy.revision),{kind:'decide',identityId:review.identityId,deviceId:review.deviceId,operationId:review.operationId,approve:true,botPermissions:review.botPermissions});
  }
  if(resumeApproved){
    await owner.stop();
    if(deliveryDelayMs)await new Promise(resolve=>setTimeout(resolve,deliveryDelayMs));
    onCleanup(t,attempt=>attempt(async()=>{owner=await startOwner({binary:process.env.PULCHRA_V2_BINARY,config:ownerConfig});await connectBotAccount(owner.client,ownerCredentials);}));
    await app.close();app=await openDesktop();page=await app.firstWindow();page.setDefaultTimeout(15000);
    await page.getByRole('button',{name:'Start bot',exact:true}).click();
    await until(async()=>(await check()).communities.some(c=>c.id===scopeId&&c.online))
      .catch(error=>{t.diagnostic('Approved bot could not finish with the owner host offline.');throw error;});
    return {app,page,scopeId,check};
  }
  await until(async()=>{await check();return (await owner.client.bot.inspect({scopeId,botIdentity:review.identityId})).active;});
  await owner.client.message.sync(scopeId);
  channel??=await createChannel();
  const roster=await owner.client.community.members({scopeId,after:''});
  assert.ok(roster.items.some(m=>m.isBot && m.identityId===review.identityId));
  await owner.client.message.sync(scopeId);
  await until(async()=>{await check();await owner.client.history.refresh({scopeId,produce:true});return (await check()).communities.some(c=>c.id===scopeId&&c.online);});
  await beforeCatalog?.(owner.client,channel.scopeId,review);
  const catalog=(await owner.client.bot.list({scopeId:channel.scopeId,after:''})).items.find(item=>item.botIdentity===review.identityId);
  assert.equal(catalog?.status,'available','Morsbot must publish a readable command catalog after admission');
  async function addMember(username,{publishProfile=true,approvedJoin=false}={}){
    const memberConfig=await config(username);
    let member=await startBotHost({binary:process.env.PULCHRA_V2_BINARY,config:memberConfig});
    onCleanup(t,attempt=>attempt(()=>member.stop()));
    const credentials={username,passphrase:'Aa1!'+randomBytes(32).toString('hex')};
    let memberStopped=false;
    const restart=async()=>{member=await startBotHost({binary:process.env.PULCHRA_V2_BINARY,config:memberConfig});await connectBotAccount(member.client,credentials);memberStopped=false;};
    onCleanup(t,attempt=>attempt(async()=>{if(memberStopped)await restart();await removeFixtureAccount(member.client,credentials);}));
    const identity=await connectBotAccount(member.client,credentials);
    if(publishProfile)await member.client.identity.publish({username,displayName:username,listed:true});
    await owner.client.message.sync(scopeId,{catchUp:true});
    const policy=await owner.client.invite.policy(scopeId);
    const {invite}=await change(Number(policy.revision),{kind:'create',duration:1800,maxUses:1,automatic:!approvedJoin});
    const {serverUrl,networkId,token,previewCapability}=invite;
    const redemption=newRequestId();
    await member.client.invite.change({requestId:redemption,scopeId,revision:0,change:{kind:'redeem',serverUrl,networkId,token,previewCapability}});
    if(approvedJoin){
      const pending=await until(async()=>(await owner.client.invite.pending({scopeId,after:0})).requests.find(row=>row.identityId===identity.identityId));
      await change(Number((await owner.client.invite.policy(scopeId)).revision),{kind:'decide',identityId:pending.identityId,deviceId:pending.deviceId,operationId:pending.operationId,approve:true});
      assert.equal((await member.client.invite.refresh(redemption)).keyStatus,'ready');
    }
    await until(async()=>(await owner.client.community.members({scopeId,after:''})).items.some(m=>m.identityId===identity.identityId));
    return {get client(){return member.client;},identity,redemption,
      stop:async()=>{await member.stop();memberStopped=true;},restart,
    };
  }
  return {addMember,server,app,page,owner,ownerCredentials,scopeId,review,channel,catalog,click,check,directory,desktop};
}

export const chooseModel=async (app,window,selection)=>{
    const file=path.resolve(selection || fileURLToPath(new URL('../AI/desktop/model.gguf',import.meta.url)));
    await access(file).catch(()=>{throw Error('Set MORSBOT_TEST_MODEL to a readable GGUF, or provide AI/desktop/model.gguf.');});
    await window.getByRole('link',{name:'Module settings',exact:true}).click();
    await window.getByRole('tab',{name:'Morsreply',exact:true}).click();
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);
    await window.getByRole('button',{name:'Choose GGUF model',exact:true}).click();
    await window.waitForFunction(file=>document.getElementById('ai-model-path').textContent===file && !document.getElementById('choose-ai-model').disabled,file,{timeout:10000});
    await window.getByRole('link',{name:'Overview',exact:true}).click();
  };

// Public channels can use community-wrapped keys without a per-device offer.
export async function availableCatalog(client,scopeId,review){
  let status='not listed';
  try {
    return await until(async()=>{
      const page=await client.bot.list({scopeId,after:''});
      const bot=page.items.find(item=>item.botIdentity===review.identityId);
      status=bot?.status??'not listed';
      return status==='available' && bot;
    });
  } catch(error) {
    throw new Error(`Morsbot catalog did not become available for the channel (last status: ${status}).`,{cause:error});
  }
}

export async function observeChannelOffer(client,scopeId,review){
    // Once the catalog is opened, custody can consume the single-use offer.
    // Observe it before that read; the fixture never publishes or grants a key.
    return until(async()=>{
      let after='';
      let pages=0;
      do{
        const page=await client.prekey.discover({scopeId,ownerDevice:review.deviceId,after});
        pages++;
        if(page.offers.some(offer=>offer.verified && offer.ownerIdentity===review.identityId))return pages;
        if(!page.hasMore)return false;
        assert.ok(page.next && page.next!==after);
        after=page.next;
      }while(after);
    });
}


export async function joinedDesktopWithPlayer(t){
  let player;
  const fixture=await joinedDesktop(t,{beforeCatalog:availableCatalog,
    beforeApproval:async(add,review,root,owner)=>{
      player=await add('player');
      await until(async()=>{
        const invite=await player.client.invite.refresh(player.redemption);
        if(invite.keyStatus==='ready')return true;
        await owner.history.refresh({scopeId:root,produce:true});
      });
      assert.equal((await player.client.identity.get(review.identityId)).deviceId,review.deviceId);
    }});
  return {...fixture,player};
}

// The operator's disposable host gives its bearer token only to the local browser fixture.
export async function startOwner({binary,config}){
  const manifest=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',import.meta.resolve('@pulchra/standard-library/central/node'))));
  assert.equal(createHash('sha256').update(await readFile(binary)).digest('hex'),manifest.hostSha256);
  const token=randomBytes(32).toString('hex');
  const child=spawn(binary,['--config',config],{stdio:['pipe','pipe','ignore'],windowsHide:true});
  const exited=once(child,'exit');
  const stop=async()=>{if(child.exitCode===null && child.signalCode===null)child.kill();await exited;};
  const lines=createInterface({input:child.stdout});
  try{
    child.stdin.end(token);
    const [announcement]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(15000)}),exited.then(()=>{throw Error('Local operator host exited.');})]);
    assert.match(announcement,/^listening 127\.0\.0\.1:\d+$/);
    const endpoint='http://'+announcement.slice(10);
    const client=connectCentralHost({endpoint,token});
    return {endpoint,token,client,stop:async()=>{client.disconnect();await stop();}};
  }catch(error){await stop();throw error;}
  finally{lines.close();}
}

