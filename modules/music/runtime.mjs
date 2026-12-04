import {createInterface} from 'node:readline';
import {terminalLog, errorDetails, isLogRecord} from '@pulchra/standard-library/logging';
import {installRadioActivity} from './activity.mjs';
import {spawn} from 'node:child_process';
import {access, readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createServer} from 'node:net';
import {chromium} from 'playwright-core';

export function captureRadioAudio() {
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function(destination, ...args) {
    if (destination === this.context.destination) {
      window.musicAudio ||= this.context.createMediaStreamDestination();
      // Capture for the call only; the bot must not monitor through local speakers.
      return connect.call(this, window.musicAudio, ...args);
    }
    return connect.call(this, destination, ...args);
  };
}

// The private Radio project and archive stay outside the public bot package.
// Only this private browser receives the audio tap; no host credentials enter it.
export async function openRadio({communityId = null} = {}) {
  let root = process.env.MORSBOT_RADIO_DIR;
  if (!root && process.env.MORSBOT_CONFIG_ROOT) {
    try { root = JSON.parse(await readFile(path.join(process.env.MORSBOT_CONFIG_ROOT, 'music', 'radio.json'), 'utf8')).projectDirectory; }
    catch (error) { if (error.code !== 'ENOENT') throw Error('Could not read the local music/radio.json settings.'); }
  }
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw Error('Configure the private Pulchra Radio projectDirectory in music/radio.json inside the bot config folder.');
  await access(path.join(root, 'scripts', 'display-server.mjs')).catch(() => {throw new Error('The configured Pulchra Radio folder does not contain scripts/display-server.mjs.');});
  const script = fileURLToPath(new URL('./radio-server.mjs', import.meta.url));
  const reservation = createServer();
  await new Promise((resolve, reject) => {reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve);});
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const server = spawn(process.execPath, [script], {cwd: root, env: {...process.env, MORSBOT_RADIO_DIR:root, PORT: String(port), MORSBOT_COMMUNITY_ID:communityId ?? ''}, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
  let browser, page;
  let startupError;
  const close = async () => {
    await page?.evaluate(() => {window.radioConnection?.close(); window.closeCallActivity?.();}).catch(() => {});
    await browser?.close().catch(() => {}); server.kill();
  };
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Radio server startup timed out.')), 15000);
      const done = error => {clearTimeout(timer); error ? reject(error) : resolve();};
      server.once('error', done); server.once('close', () => done(new Error(startupError ?? 'Radio server exited before playback started. Check the music logs.')));
      const receive = line => {
        let record; try {record=JSON.parse(line);} catch {}
        if(!isLogRecord(record)) {done(new Error('Radio emitted an invalid log record')); return;}
        terminalLog(record.text,record);
        if(record.level === 'error') startupError = record.text;
        if(record.fields.event === 'radio_ready') done();
      };
      createInterface({input:server.stdout}).on('line',receive);
      // Runtime warnings may be written to stderr before the ready record.
      // Only stdout carries the startup protocol. Forward structured errors only.
      createInterface({input:server.stderr}).on('line',line=>{
        let record;try {record=JSON.parse(line);} catch {return;}
        if(isLogRecord(record)){
          terminalLog(record.text,record);
          if(record.level === 'error') startupError = record.text;
        }
      });
    });
    browser = await chromium.launch({channel: process.env.MORSBOT_MUSIC_BROWSER || 'msedge', headless: true,
      args: ['--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--allow-loopback-in-peer-connection']});
    page = await browser.newPage({viewport: {width: 1280, height: 720}});
    page.on('console', message=>{if(message.text().startsWith('Radio activity:'))terminalLog(message.text().slice(0,300),{level:'warn',source:'morsbot.radio'});});
    await page.addInitScript(captureRadioAudio);
    await page.goto(`http://127.0.0.1:${port}`, {waitUntil: 'domcontentloaded'});
    await page.evaluate(async () => {
      await window.radioPlayerReady;
      if (!window.radioPlayer?.state) throw Error('Pulchra Radio has no playable archive tracks.');
      if (window.radioPlayer.state().paused) {
        const error = await window.radioPlayer.toggle();
        if (error) throw Error(error);
      }
    });
    await page.waitForFunction(() => window.musicAudio && !document.querySelector('audio')?.paused && document.querySelector('audio')?.currentTime > 0, null, {timeout: 20000});
    return {page, browser, close};
  } catch (error) {await close(); throw error;}
}

// The radio page gets one sealing operation. The host token, call key and
// server signaling client remain outside the page. No microphone is opened.
const radioSeal=new WeakMap();
const activityFrames=new WeakMap();
export async function publishRadioAudio(page, client, {callId, generation, handle, deviceId, roster}) {
  const seal=async data=>(await client.media.frame(callId,{generation,handle,sourceDevice:deviceId,kind:'opus',action:'seal',data})).data;
  if (!radioSeal.has(page)) await page.exposeFunction('sealRadioFrame',data=>radioSeal.get(page)(data));
  radioSeal.set(page,seal);
  if(!activityFrames.has(page))await page.exposeFunction('radioActivityFrame',(source,action,data)=>activityFrames.get(page)(source,action,data));
  activityFrames.set(page,async(sourceDevice,action,data)=>(await client.media.frame(callId,{generation,handle,sourceDevice,kind:'activity',action,data})).data);
  try {
    const {offer, mid} = await page.evaluate(async ({deviceId,participants}) => {
      const [track] = window.musicAudio.stream.getAudioTracks();
      if (!track || track.readyState!=='live') throw Error('Radio has no live audio track.');
      window.radioConnection?.close();
      window.radioActivityConnection?.close();
      const pc = new RTCPeerConnection({iceServers:[], encodedInsertableStreams:true});
      window.radioConnection = pc;
      const channel=pc.createDataChannel('pulchra.activity.v1',{ordered:true});
      const definition=window.radioDefinition;
      window.radioActivityConnection=window.PulchraCentralActivity.connectCallActivity(channel,{
        deviceId,sourceDevice:deviceId,participants,
        seal:data=>window.radioActivityFrame(deviceId,'seal',data),
        open:(source,data)=>window.radioActivityFrame(source,'open',data),
        onError:error=>console.error('Radio activity:',String(error)),
        definition:{page:{...definition.page,metadata:definition.metadata},request:(...args)=>definition.request(...args),resource:async(...args)=>{
          const response=await definition.resource(...args);
          if(!response.ok)throw Error('Radio resource unavailable');
          const bytes=new Uint8Array(await response.arrayBuffer());
          if(bytes.length>5*1024*1024)throw Error('Radio resource too large');
          return {body:bytes.toBase64(),type:response.headers.get('content-type')??'application/octet-stream'};
        }}
      });
      const tx = pc.addTransceiver(track, {direction:'sendonly'});
      tx.setCodecPreferences(RTCRtpSender.getCapabilities('audio').codecs.filter(c => c.mimeType.toLowerCase()==='audio/opus'));
      const {readable,writable} = tx.sender.createEncodedStreams();
      readable.pipeThrough(new TransformStream({async transform(frame, controller) {
        frame.data = Uint8Array.fromBase64(await window.sealRadioFrame(new Uint8Array(frame.data).toBase64())).buffer;
        controller.enqueue(frame);
      }})).pipeTo(writable).catch(() => pc.close());
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      return {offer, mid:tx.mid};
    }, {deviceId,participants:roster.participants});
    const answer = await client.media.transport(callId, {generation, handle, offer, tracks:[{mid, sourceDevice:deviceId, kind:'audio'}]});
    await page.evaluate(answer => window.radioConnection.setRemoteDescription(answer), answer);
  } catch (error) {
    await page.evaluate(() => window.radioConnection?.close()).catch(() => {});
    throw error;
  }
}

// The worker supplies its authenticated local SDK client only to this adapter.
export async function createRadioPlayer(_client,{onCallChanged=()=>{}}={}) {
  let active;
  return {
    async join(client,channelId) {
      const {enterMediaRoom}=await import('@pulchra/standard-library/call-membership');
      const {host,scopeId}=client.musicChannel(channelId);
      const {deviceId}=await host.server.session();
      const radio=await openRadio({communityId:client.communityId});
      try {await installRadioActivity(radio.page);}catch(error){await radio.close();throw error;}
      const activity=await radio.page.evaluate(()=>window.radioDefinition.metadata);
      let room,previous,closing,hintTimer,publication=Promise.resolve();
      const announce=()=>publication=publication.catch(()=>{}).then(async()=>{
        if(closing)return;
        await host.signals.publish({scopeId,kind:'call',active:true,
          callMedia:{microphoneEnabled:true,cameraEnabled:false,screenSharing:false,activity}});
      });
      const renew=()=>{hintTimer=setTimeout(()=>{void announce().catch(error=>terminalLog('Music call announcement failed',{level:'warn',source:'morsbot.music',fields:{error:errorDetails(error)}})).finally(()=>{if(!closing)renew();});},20000);};
      const close=()=>closing??=(async()=>{
        clearTimeout(hintTimer);onCallChanged(false);
        try { await radio.close(); } finally {
          try { await room?.close(); } finally {
            await publication.catch(()=>{});
            await host.signals.publish({scopeId,kind:'call',active:false});
          }
        }
      })();
      try {
        room=await enterMediaRoom(host,{scopeId,deviceId,kind:'music',
          async onReady(next){
            if (next.roster.participants.length<2 || previous===next.handle) return;
            await publishRadioAudio(radio.page,host,next);
            previous=next.handle;
          },
          onEnd(error){terminalLog('Music session ended',{level:'warn',source:'morsbot.music',fields:{error:errorDetails(error)}});void close().catch(error=>terminalLog('Music cleanup failed',{level:'warn',source:'morsbot.music',fields:{error:errorDetails(error)}}));}
        });
        await announce();renew();onCallChanged(true);
        radio.browser.once('disconnected',()=>{void close().catch(()=>{});});
        active={get closed(){return !!closing || room.closed;},close};
        return active;
      } catch(error) {await close().catch(()=>{});throw error;}
    },
    async close(){await active?.close();active=undefined;}
  };
}
