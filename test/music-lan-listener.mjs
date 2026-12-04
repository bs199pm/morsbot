// Runs in the laptop's interactive Windows session. Credentials and frame
// decryption stay on this computer. Only public identity and playback stats
// are returned to the orchestrator.
import {readFile,writeFile,rename,access} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {newRequestId} from '@pulchra/standard-library';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {enterMediaRoom} from '@pulchra/standard-library/call-membership';
import {chromium} from 'playwright-core';
const save=async(name,value)=>{await writeFile(name+'.new',JSON.stringify(value));await rename(name+'.new',name);};
async function waitFile(name){
  for(let i=0;i<600;i++){try{return JSON.parse(await readFile(name,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
    if(await access('stop').then(()=>true,()=>false))throw Error('Test ended');
    await delay(250);}
  throw Error('Missing checkpoint '+name);
}
let host,browser,voice,music,stage='start';
async function run(){
  const input=JSON.parse(await readFile('input.json','utf8'));
  await writeFile('host.json',JSON.stringify({bind:'127.0.0.1:0',default_server_url:input.origin,server_ca_certificate:path.resolve('ca.pem'),data_dir:path.resolve('data'),local_token_stdin:true}));
  host=await startCentralHost({binary:path.resolve('host.exe'),config:path.resolve('host.json'),sha256:input.hostSha256});
  const client=host.client;
  stage='enroll';
  const username='radio'+randomBytes(5).toString('hex');
  await client.account.create({username,passphrase:'Aa1!'+randomBytes(32).toString('hex')});
  const identity=await client.server.enroll();await client.server.session();
  await client.identity.publish({username,displayName:username,listed:true});
  const {serverUrl,networkId,token,previewCapability}=input.invite;
  const redemption=newRequestId();
  await client.invite.change({scopeId:input.root,requestId:redemption,revision:0,change:{kind:'redeem',serverUrl,networkId,token,previewCapability}});
  await save('identity.json',{identityId:identity.identityId,deviceId:identity.deviceId});
  await waitFile('admitted.json');
  for(let i=0;i<60;i++){
    if((await client.invite.refresh(redemption)).keyStatus==='ready')break;
    await delay(250);
  }
  await client.identity.get(input.botIdentity);
  stage='voice';
  browser=await chromium.launch({channel:'msedge',args:['--autoplay-policy=no-user-gesture-required']});
  const page=await browser.newPage();
  voice=await enterMediaRoom(client,{scopeId:input.scopeId,deviceId:identity.deviceId,onReady(){}});
  await save('voice.json',{callId:voice.callId});
  await waitFile('playing.json');
  const stream=(await client.media.roster(voice.callId)).musicStreams?.[0];
  if(!stream || stream.sourceDevice!==input.botDevice)throw Error('Missing installed music source.');
  stage='music';
  let playback,ended;
  const ready=new Promise((resolve,reject)=>{playback=resolve;ended=reject;});
  music=await enterMediaRoom(client,{scopeId:input.scopeId,callId:stream.callId,deviceId:identity.deviceId,generation:Number(stream.generation),onEnd:ended,
    async onReady(room){
      if(!playback)return;
      await page.exposeFunction('openFrame',async data=>(await client.media.frame(room.callId,{generation:room.generation,handle:room.handle,kind:'opus',sourceDevice:stream.sourceDevice,action:'open',data})).data);
      const {offer,mid}=await page.evaluate(async()=>{
        const pc=new RTCPeerConnection({iceServers:[],encodedInsertableStreams:true});window.pc=pc;
        pc.ontrack=e=>{const el=new Audio();document.body.append(el);el.srcObject=new MediaStream([e.track]);el.autoplay=true;};
        const rx=pc.addTransceiver('audio',{direction:'recvonly'});
        rx.setCodecPreferences(RTCRtpReceiver.getCapabilities('audio').codecs.filter(c=>c.mimeType.toLowerCase()==='audio/opus'));
        const {readable,writable}=rx.receiver.createEncodedStreams();
        readable.pipeThrough(new TransformStream({async transform(f,w){f.data=Uint8Array.fromBase64(await window.openFrame(new Uint8Array(f.data).toBase64())).buffer;w.enqueue(f);}})).pipeTo(writable).catch(()=>pc.close());
        const offer=await pc.createOffer();await pc.setLocalDescription(offer);return {offer,mid:rx.mid};
      });
      const answer=await client.media.transport(room.callId,{generation:room.generation,handle:room.handle,offer,tracks:[{mid,sourceDevice:stream.sourceDevice,kind:'audio'}]});
      await page.evaluate(answer=>window.pc.setRemoteDescription(answer),answer);playback();playback=null;
    }});
  await Promise.race([ready,delay(20000).then(()=>{throw Error('Music key deadline');})]);
  stage='decode';
  const stats=await page.evaluate(async()=>{
    const deadline=performance.now()+18000;
    let last;
    do {
      const rows=[...(await window.pc.getStats()).values()];
      const rx=rows.find(s=>s.type==='inbound-rtp'&&s.kind==='audio'&&s.totalAudioEnergy>0&&s.totalSamplesReceived>2000);
      const transport=rows.find(s=>s.type==='transport'&&s.id===rx?.transportId);
      const pair=rows.find(s=>s.id===transport?.selectedCandidatePairId);
      const remote=rows.find(s=>s.id===pair?.remoteCandidateId);
      if(rx&&remote)return {samples:rx.totalSamplesReceived,energy:rx.totalAudioEnergy,address:remote.address,port:remote.port,protocol:remote.protocol};
      last={connection:window.pc.connectionState,audio:rows.filter(s=>s.type==='inbound-rtp').map(s=>[s.packetsReceived,s.totalSamplesReceived,s.totalAudioEnergy])};
      await new Promise(resolve=>setTimeout(resolve,100));
    }while(performance.now()<deadline);
    throw Error('Playback deadline '+JSON.stringify(last));
  });
  await save('audio.json',stats);await waitFile('finish.json');
}
try{await run();}
catch(error){await save('failure.json',{stage,error:error.code??error.name,status:error.status,message:String(error.message).slice(0,180)});}
finally{
  await browser?.close();
  await music?.close().catch(()=>{});await voice?.close().catch(()=>{});
  try{await host?.client.account.remove();}finally{await host?.stop();await save('done.json',true);}
}
