import test from 'node:test';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {newRequestId,centralInviteUri} from '@pulchra/standard-library';
import {connectBotAccount} from '../desktop/central-account.mjs';
import {requestBotAdmission,checkBotAdmission} from '../desktop/central-invitation.mjs';
import {removeFixtureAccount} from './central-fixture-cleanup.mjs';
import {createRadioPlayer} from '../modules/music/runtime.mjs';
import {centralServer} from '../../frontend/acceptance/central-server-fixture.mjs';
import {testDirectory,onCleanup} from '../../frontend/acceptance/test-workspace.mjs';

const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(probe,timeout=30000){const deadline=Date.now()+timeout;do{const v=await probe();if(v)return v;await pause(250);}while(Date.now()<deadline);throw Error('Radio acceptance timed out');}
test('private Radio: bot starts alone, two encrypted listener views share controls and browse independently',
  {timeout:180000,skip:!process.env.MORSBOT_RADIO_DIR},async t=>{
  process.env.PULCHRA_ACCEPTANCE_FIXTURES??=path.resolve('../frontend/acceptance');
  const {startOwner}=await import('./central-desktop-fixture.mjs');
  const hash=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
  const server=await centralServer(t,{path:process.env.PULCHRA_SERVER_BINARY,sha256:await hash(process.env.PULCHRA_SERVER_BINARY)},{enableMedia:true,
    observeRequest:(method,url)=>status=>{if(status>=400)t.diagnostic(`Server ${method} ${url.split('?')[0]}: ${status}`);}});
  const directory=await testDirectory(t,'radio-central-');
  const ui=createServer(async(req,res)=>{
    if(['/call-activity/index.html','/call-activity/runner.js'].includes(req.url)){
      res.setHeader('content-type',req.url.endsWith('.js')?'text/javascript':'text/html');
      res.end(await readFile(path.resolve('../frontend/public'+req.url)));
    }else{res.setHeader('content-type','text/html');res.end('<!doctype html><body></body>');}
  });
  onCleanup(t,attempt=>attempt(()=>new Promise(resolve=>{ui.closeAllConnections();ui.close(resolve);})));
  await new Promise(resolve=>ui.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+ui.address().port;
  async function actor(username){
    const config=path.join(directory,username+'.json');
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(directory,username),default_server_url:server.origin,allow_loopback_server_http:true,local_token_stdin:true,browser_origins:[origin]}));
    const host=await startOwner({binary:process.env.PULCHRA_V2_BINARY,config});
    onCleanup(t,attempt=>attempt(()=>host.stop()));
    const credentials={username,passphrase:'Aa1!'+randomBytes(32).toString('hex')};
    const identity=await connectBotAccount(host.client,credentials);
    onCleanup(t,attempt=>attempt(()=>removeFixtureAccount(host.client,credentials)));
    return {...host,identity,username};
  }
  const owner=await actor('radioowner'),bot=await actor('radiobot'),listener=await actor('listener');
  const {scopeId:root}=await owner.client.community.create({requestId:newRequestId(),name:'Radio acceptance'});
  const revision=async()=>{await owner.client.message.sync(root);return Number((await owner.client.community.ownership(root)).revision);};
  const {scopeId}=await owner.client.channel.create({requestId:newRequestId(),parentScopeId:root,parentRevision:await revision(),name:'Radio',description:'',private:false,nsfw:false,anonymous:false});
  const change=async change=>owner.client.invite.change({requestId:newRequestId(),scopeId:root,revision:await revision(),change});
  await change({kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:3600,maxUses:5,defaultDuration:1800,defaultUses:1,noExpiry:false,unlimited:false});
  let {invite}=await change({kind:'create',duration:1800,maxUses:1,automatic:true});
  const request=await requestBotAdmission(bot.client,centralInviteUri(invite),newRequestId());
  const review=(await owner.client.invite.pending({scopeId:root,after:0})).requests[0];
  await change({kind:'decide',identityId:review.identityId,deviceId:review.deviceId,operationId:review.operationId,approve:true,botPermissions:review.botPermissions});
  await until(async()=>await checkBotAdmission(bot.client,request,bot.identity.identityId,new AbortController().signal)==='active');
  ({invite}=await change({kind:'create',duration:1800,maxUses:1,automatic:true}));
  const {serverUrl,networkId,token,previewCapability}=invite;
  await listener.client.invite.change({requestId:newRequestId(),scopeId:root,revision:0,change:{kind:'redeem',serverUrl,networkId,token,previewCapability}});
  const roleId='role_'+'c'.repeat(51)+'a';
  await owner.client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'put',roleId,roleRevision:0,position:30,permissions:65,name:'Listeners'}});
  for(const a of [bot,listener])await owner.client.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),change:{kind:'assign',roleId,roleRevision:1,identityId:a.identity.identityId}});
  const radio=await createRadioPlayer();onCleanup(t,attempt=>attempt(()=>radio.close()));
  assert.equal((await owner.client.media.active(scopeId)).callId,null);
  await radio.join({communityId:root,musicChannel:()=>({host:bot.client,scopeId})},scopeId);
  assert.ok((await owner.client.media.active(scopeId)).callId);
  const bundle=await build({stdin:{contents:`import {connectCentralHost} from '@pulchra/standard-library';window.connectCentralHost=connectCentralHost;import {openCentralVoice} from './src/core/runtime/central-voice.mjs';import {connectActivityFrame} from './src/core/services/call-activity-frame.ts';window.openCentralVoice=openCentralVoice;window.connectActivityFrame=connectActivityFrame;`,resolveDir:path.resolve('../frontend')},bundle:true,write:false,platform:'browser'});
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
  onCleanup(t,attempt=>attempt(()=>browser.close()));
  async function view(actor){
    const page=await browser.newPage();page.setDefaultTimeout(15000);
    await page.addInitScript(()=>{
      const Native=window.RTCPeerConnection;window.connections=[];
      window.RTCPeerConnection=class extends Native {constructor(...args){super(...args);this.channels=[];window.connections.push(this);}
        createDataChannel(...args){const c=super.createDataChannel(...args);this.channels.push(c);return c;}};
    });
    page.on('console',msg=>{if(msg.type()==='error'&&!msg.text().startsWith('Blocked autofocusing'))t.diagnostic(actor.username+': '+msg.text().slice(0,250));});
    await page.goto(origin);await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.evaluate(async ({scopeId,endpoint,token})=>{
      window.decryptedAudio=0;window.failures=[];window.ended=[];window.activityTrace=[];
      const direct=window.connectCentralHost({endpoint,token});
      const host=new Proxy(direct,{get:(target,group)=>group!=='media'?target[group]:new Proxy(target.media,{get:(media,method)=>(...args)=>{
        return media[method](...args).then(v=>{if(method==='frame'&&args[1].kind==='activity')window.frameState={callId:args[0],...args[1]};if(method==='frame'&&args[1].kind==='opus'&&args[1].action==='open')window.decryptedAudio++;return v;});
      }})});
      window.voice=await window.openCentralVoice(host,scopeId,()=>null,{onPeers(){},onMusic(id,stream){
        window.musicMeter?.context.close();window.musicMeter?.element.remove();
        if(!stream){window.musicMeter=null;return;}
        const element=new Audio();element.autoplay=true;element.muted=true;element.srcObject=stream;document.body.append(element);void element.play();
        const context=new AudioContext(),source=context.createMediaStreamSource(stream),analyser=context.createAnalyser(),gain=context.createGain();
        gain.gain.value=0;source.connect(analyser);analyser.connect(gain);gain.connect(context.destination);void context.resume();window.musicMeter={context,analyser,element};
      },onEnd:e=>{console.error('call-ended',String(e));window.ended.push(String(e));},onError:e=>{console.error('call-error',String(e));window.failures.push({message:String(e),status:e?.status});},onActivity:(id,value)=>{
        if(!value)return;
        const original=value.activity;
        const traced=(method)=>(...args)=>{
          const item={method,path:method==='resource'?args[0]:args[0],started:Date.now()};window.activityTrace.push(item);
          return original[method](...args).then(result=>{item.elapsed=Date.now()-item.started;return result;},error=>{item.error=String(error);throw error;});
        };
        value.activity={...original,request:traced('request'),resource:traced('resource')};
        window.activity=value.activity;
        window.detach?.();document.querySelector('iframe')?.remove();
        const frame=document.createElement('iframe');frame.setAttribute('sandbox','allow-scripts allow-forms');frame.src='/call-activity/index.html';frame.style='width:1200px;height:800px';
        frame.addEventListener('load',()=>{window.detach=window.connectActivityFrame(frame,value.activity);},{once:true});document.body.append(frame);
      }});
    },{scopeId,endpoint:actor.endpoint,token:actor.token});
    onCleanup(t,attempt=>attempt(()=>page.evaluate(()=>window.voice?.close())));
    await page.waitForFunction(()=>!!window.activity,null,{timeout:45000}).catch(async error=>{
      t.diagnostic(JSON.stringify(await page.evaluate(()=>({failures:window.failures,connections:window.connections.map(p=>({connection:p.connectionState,ice:p.iceConnectionState,sctp:p.sctp?.state,channels:p.channels.map(c=>({label:c.label,state:c.readyState,buffered:c.bufferedAmount}))}))}))));throw error;
    });
    t.diagnostic(`${actor.username}: received activity page`);
    return page;
  }
  const verifyAudio=async page=>until(()=>page.evaluate(()=>{const a=window.musicMeter?.analyser;if(!a)return false;const samples=new Float32Array(a.fftSize);a.getFloatTimeDomainData(samples);return samples.some(v=>Math.abs(v)>0.001);}),10000).catch(async error=>{
    console.log('audio-diagnostics',JSON.stringify(await page.evaluate(async()=>({decrypted:window.decryptedAudio,context:window.musicMeter?.context.state,failures:window.failures,peers:await Promise.all(window.connections.map(async pc=>({state:pc.connectionState,stats:[...(await pc.getStats()).values()].filter(row=>['inbound-rtp','transport','codec'].includes(row.type))})))}))));throw error;
  });
  const first=await view(owner);
  const firstFrame=first.frameLocator('iframe');
  const state=page=>page.evaluate(()=>window.activity.request('state'));
  const initial=await state(first);
  await until(async()=>await firstFrame.locator('.song-name').innerText()===initial.current.title).catch(async error=>{
    t.diagnostic(JSON.stringify({expected:initial.current.title,visible:await firstFrame.locator('.song-name').innerText(),detail:await first.evaluate(()=>({trace:window.activityTrace,failures:window.failures}))}));throw error;
  });
  await verifyAudio(first);console.log('First listener receives audio before second arrival');
  await firstFrame.locator('body').evaluate(()=>{window.viewIdentity='first-view';location.hash='#queue';});
  const second=await view(listener),secondFrame=second.frameLocator('iframe');
  await until(async()=>(await state(first)).current.audioSrc===(await state(second)).current.audioSrc);
  console.log('Both listener states agree');
  const previous=(await state(first)).current.audioSrc;
  await firstFrame.getByRole('button',{name:'Next track',exact:true}).first().click();
  await until(async()=>(await state(first)).current.audioSrc!==previous);
  console.log('Next track changed shared player');
  const changed=await state(first);
  await until(async()=>(await state(second)).current.audioSrc===changed.current.audioSrc);
  await firstFrame.locator('.mini-title').waitFor({timeout:15000});await secondFrame.locator('.song-name').waitFor({timeout:15000});
  await until(async()=>await firstFrame.locator('.mini-title').getAttribute('title')===changed.current.title && await secondFrame.locator('.song-name').getAttribute('title')===changed.current.title);
  console.log('Both listener views display the new track');
  assert.equal(await firstFrame.locator('body').evaluate(()=>window.viewIdentity),'first-view','listener arrival preserves the existing view');
  await firstFrame.locator('body').evaluate(()=>location.hash='#artists');
  assert.notEqual(await firstFrame.locator('body').evaluate(()=>location.hash),await secondFrame.locator('body').evaluate(()=>location.hash));
  for(const page of [first,second])await verifyAudio(page);
  console.log('Both listeners receive audio');
  const sender=await first.evaluate(()=>window.frameState),recipient=await second.evaluate(()=>window.frameState);
  const {callId:senderCall,...senderFrame}=sender,{callId:recipientCall,...recipientFrame}=recipient;
  assert.equal(sender.callId,recipient.callId);assert.equal(sender.generation,recipient.generation);
  const plain=Buffer.from('authenticated activity acceptance').toString('base64');
  const {data}=await owner.client.media.frame(sender.callId,{...senderFrame,sourceDevice:owner.identity.deviceId,action:'seal',data:plain});
  const input={...recipientFrame,sourceDevice:owner.identity.deviceId,action:'open',data};
  const damaged=Buffer.from(data,'base64');damaged[damaged.length-1]^=1;
  const denied=error=>error.status===403;
  await assert.rejects(listener.client.media.frame(recipient.callId,{...input,data:damaged.toString('base64')}),denied);
  await assert.rejects(listener.client.media.frame(recipient.callId,{...input,kind:'opus'}),denied);
  await assert.rejects(listener.client.media.frame(recipient.callId,{...input,generation:recipient.generation-1}),denied);
  assert.equal((await listener.client.media.frame(recipient.callId,input)).data,plain);
  await assert.rejects(listener.client.media.frame(recipient.callId,input),denied);
  for(const page of [first,second]){
    assert.deepEqual(await page.evaluate(()=>window.ended),[]);
    // Frames from the revoked generation may be rejected while a participant
    // joins. Above we verify the replacement connection delivers real audio.
    assert.deepEqual(await page.evaluate(()=>window.failures.filter(error=>error.status!==403)),[]);
  }
});
