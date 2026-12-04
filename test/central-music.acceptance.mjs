import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {newRequestId} from '@pulchra/standard-library';
import {enterMediaRoom} from '@pulchra/standard-library/call-membership';
import {joinedDesktop,availableCatalog,startOwner,until} from './central-desktop-fixture.mjs';
import {execFile} from 'node:child_process';
import {createServer} from 'node:net';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {cardDriver} from './central-command-driver.mjs';
import {publishSavedProfile} from '../desktop/profile.mjs';
import {stageListener,lan as musicLan} from './music-lan.mjs';

test('Morsbot starts and stops private Radio audio from its signed slash-command catalog',{skip:!process.env.MORSBOT_RADIO_DIR?'Private Radio installation not configured':false},async t=>{
  const laptop=process.env.MORSBOT_MUSIC_LAN==='1'?await stageListener(t):null;
  const reservation=createServer();await new Promise(done=>reservation.listen(0,'127.0.0.1',done));
  const browserPort=reservation.address().port;await new Promise(done=>reservation.close(done));
  const {directory,desktop,check,server,owner,ownerCredentials,scopeId:root,channel,review,catalog}=await joinedDesktop(t,{startOwner,browserOrigins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],beforeCatalog:availableCatalog,enableMedia:true,lan:laptop?musicLan:undefined,
    serverArtifact:process.env.PULCHRA_MUSIC_SERVER_SHA256?{path:process.env.PULCHRA_SERVER_BINARY,sha256:process.env.PULCHRA_MUSIC_SERVER_SHA256}:undefined});
  const client=owner.client,scopeId=channel.scopeId;
  const revision=async()=>{await client.message.sync(root,{catchUp:true});return Number((await client.community.ownership(root)).revision);};
  const roleId='role_'+'c'.repeat(51)+'a';
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',roleId,roleRevision:0,position:30,permissions:65,name:'Radio'}});
  await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'assign',roleId,roleRevision:1,identityId:review.identityId}});
  const {command,press}=cardDriver(client,scopeId,review,catalog);
  const opened=await command('music');
  assert.match(await press(opened.scopeId,opened.messages.messages[0].operationId,()=>true,{choice:'0',enabled:true}),/Saved\./);
  if(laptop){
    const {invite}=await client.invite.change({requestId:newRequestId(),scopeId:root,revision:await revision(),change:{kind:'create',duration:1800,maxUses:1,automatic:true}});
    const {readFile}=await import('node:fs/promises');
    const {hostSha256}=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',import.meta.resolve('@pulchra/standard-library/central/node'))));
    await laptop.start({origin:server.origin,hostSha256,root,scopeId,invite,botIdentity:review.identityId,botDevice:review.deviceId},server.ca);
    const remote=await until(()=>laptop.checkpoint('identity.json'));
    await until(async()=>(await client.community.members({scopeId:root,after:''})).items.some(m=>m.identityId===remote.identityId));
    await client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'assign',roleId,roleRevision:1,identityId:remote.identityId}});
    await laptop.put('admitted.json',true);
    const voice=await until(async()=>{await client.history.refresh({scopeId:root,produce:true});return laptop.checkpoint('voice.json');});
    assert.match((await command('music join')).messages.messages[0].text,/Started playing radio audio/);
    // Only a current participant can discover music subscriptions. Query this
    // on the laptop through its own SDK, never from the moderator's session.
    await laptop.put('playing.json',{callId:voice.callId});
    const audio=await until(()=>laptop.checkpoint('audio.json'));
    t.diagnostic(JSON.stringify({laptopAudio:audio}));
    assert.equal(audio.address,musicLan.address);assert.equal(audio.protocol,'udp');assert.ok(audio.energy>0&&audio.samples>2000);
    assert.match((await command('music leave')).messages.messages[0].text,/Stopped music/);
    await laptop.put('finish.json',true);await until(()=>laptop.checkpoint('done.json'));return;
  }
  if(process.env.MORSBOT_MUSIC_RENDERED==='1'){
    const fixture=path.join(directory,'music-browser.json');
    const own=await client.server.session();
    await writeFile(path.join(directory,'profile.json'),JSON.stringify({displayName:'Radio owner',description:'Radio acceptance',styleCode:'',
      avatarData:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZaUAAAAASUVORK5CYII='}));
    await publishSavedProfile(client,directory,own.identityId,ownerCredentials.username);
    for(const entry of (await client.community.list()).communities){
      if(!['community','unknown'].includes(entry.kind))continue;
      t.diagnostic(JSON.stringify({kind:entry.kind,root:entry.scopeId===root,metadata:entry.metadataState,status:entry.status}));
      if(entry.status==='accepted'&&entry.metadataState==='pending'&&entry.name===null)continue;
      for(const op of ['get','summary','appearance'])try{await client.community[op](entry.scopeId);}
      catch(error){throw Error('Community catalog '+op+' '+entry.kind+' root='+String(entry.scopeId===root)+' returned '+error.status);}
    }
    await client.account.lock();
    await writeFile(fixture,JSON.stringify({music:true,morsbot:true,hostOrigin:owner.endpoint,token:owner.token,
      username:ownerCredentials.username,password:ownerCredentials.passphrase,browserPort,botCatalog:{scopeId:root,channelId:scopeId,botIdentity:review.identityId}}));
    const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
    try{
      const result=await promisify(execFile)(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/bot-catalog.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{cwd:path.dirname(process.env.PULCHRA_ACCEPTANCE_FIXTURES),windowsHide:true,timeout:255000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
      assert.match(result.stdout,/1 passed|1 successful/i);
    }catch(error){
      t.diagnostic(String(error.stdout??'').slice(-3500));t.diagnostic(String(error.stderr??'').slice(-1500));
      t.diagnostic(JSON.stringify((await check()).logs.slice(-8)));
      throw error;
    }
    return;
  }
  const {deviceId}=await client.server.session();
  assert.equal((await client.media.active(scopeId)).callId,null);
  assert.match((await command('music join')).messages.messages[0].text,/Started playing radio audio/);
  await until(async()=>{
    const hints=await client.signals.list({scopeId,kind:'call',after:''});
    return hints.items.some(row=>row.identityId===review.identityId && row.callMedia?.microphoneEnabled);
  });
  await until(async()=>{
    const presence=await client.signals.list({scopeId:review.identityId,kind:'presence',after:''});
    return presence.items.some(row=>row.presence==='busy');
  });
  const active=await client.media.active(scopeId);
  assert.ok(active.callId,'Music creates a voice session before any listener joins');
  const ended=Promise.withResolvers();
  const voice=await enterMediaRoom(client,{scopeId,callId:active.callId,generation:Number(active.generation),deviceId,onReady(){},onEnd:ended.resolve});
  try {
    const stream=await until(async()=>(await client.media.roster(voice.callId)).musicStreams?.[0]);
    assert.equal(stream.sourceDevice,review.deviceId);
    const ready=Promise.withResolvers();
    const startedListening=performance.now();
    const listener=await enterMediaRoom(client,{scopeId,deviceId,callId:stream.callId,generation:Number(stream.generation),onReady:ready.resolve,onEnd:ended.resolve});
    try {
      const room=await Promise.race([
        ready.promise,
        ended.promise.then(error=>{throw error;}),
        delay(15000,null,{ref:false}).then(()=>{throw Error('Music listener waited 15s for its stream key.');}),
      ]);
      t.diagnostic(`Listener opened its stream key in ${Math.round(performance.now()-startedListening)}ms (publisher: ${room.roster.participants[0].deviceId===deviceId?'listener':'bot'}).`);
      const stopped=await command('music leave');
      assert.match(stopped.messages.messages[0].text,/Stopped music/);
      assert.equal((await client.media.roster(voice.callId)).musicStreams?.length??0,0);
      await until(async()=>!(await client.signals.list({scopeId,kind:'call',after:''})).items.some(row=>row.identityId===review.identityId));
      await until(async()=>(await client.signals.list({scopeId:review.identityId,kind:'presence',after:''})).items.some(row=>row.presence==='online'));
    }finally{await listener.close();}
  }finally{await voice.close();}
});
