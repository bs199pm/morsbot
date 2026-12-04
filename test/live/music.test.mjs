import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {channelClient, newOperationId} from '@pulchra/standard-library';
import {registerCommands, slashCommands, createCommandsHandler} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {MusicModule} from '../../.build/modules/music.js';
import {request} from '../../.build/modules/music/runtime.mjs';
import {createFixture} from './fixture.mjs';
const nodes = tree => [tree, ...tree.children.flatMap(nodes)];
async function until(read, accept, label, timeout = 30000) {
  const deadline = Date.now() + timeout;
  for (;;) {const value = await read(); if (accept(value)) return value; assert.ok(Date.now() < deadline, label + ': ' + JSON.stringify(value)); await delay(200);}
}

test('native /music settings, sustained radio reception, and leave', {timeout: 360000}, async t => {
  let module, client, channelId, browser;
  // Close media before the fixture revokes credentials and stops native peers.
  t.after(async () => {
    try {if (module && client) await module.leave({client, channelId, replyPrivate: async () => {}});}
    finally {await browser?.close();}
  });
  const fixture = await createFixture(t, {botPermissions: '195'});
  const {owner, bot} = fixture; channelId = fixture.channelId;
  // Negotiate before settings/catalog writes start changing the delivery stamp.
  await request(owner.client, 'handshake_request', {extension: 'pulchra.calls.v1'}, 'handshake_response');
  const directory = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'music-live-')) + path.sep);
  t.after(() => rm(directory, {recursive: true, force: true}));
  module = new MusicModule(directory); client = channelClient(bot.client, channelId);
  const commands = slashCommands(module), catalog = await registerCommands(client, commands);
  await until(() => owner.client.command.request({kind: 'catalog', channel_id: channelId}), p => p.rows.some(row => row.id === catalog), 'music catalog');
  async function invoke(name) {
    const id = newOperationId();
    await owner.client.command.request({kind: 'write', operation_id: id, channel_id: channelId, action: {kind: 'invoke', bot: client.authorId, catalog_revision: catalog, name, arguments: {}, expires_at_ms: Date.now() + 45000}});
    const pending = await until(() => client.command.request({kind: 'pending', channel_id: channelId}), p => p.rows.some(r => r.id === id), name + ' pending');
    await createCommandsHandler(client, commands, catalog)({...pending, rows: pending.rows.filter(r => r.id === id)});
    return until(() => owner.client.command.request({kind: 'status', invocation_id: id}), p => p.state === 'completed', name + ' response');
  }
  const settings = await invoke('music');
  const tree = settings.response_embed;
  const button = nodes(tree).find(n => n.id === 'save');
  // The frontend omits empty optional text fields from action submissions.
  const fields = Object.fromEntries(nodes(tree).filter(n => n.field && n.field.value !== undefined && n.field.value !== '').map(n => [n.field.name, n.field.value]));
  const interaction = newOperationId();
  await owner.client.command.request({kind: 'write', operation_id: interaction, channel_id: channelId, action: {kind: 'interact', bot: client.authorId, action_id: button.action.id,
    source: {post_id: settings.response_id, revision: tree.revision, button: nodes(tree).filter(n => n.tag === 'button').indexOf(button)}, arguments: {...fields, enabled: true, channel: channelId, choice: '-1'}, expires_at_ms: Date.now() + 90000}});
  const pending = await until(() => client.command.request({kind: 'pending_interactions', channel_id: channelId}), p => p.rows.some(r => r.id === interaction), 'settings save');
  await createInteractionsHandler(client, {'music.manage': c => module.update(c)}, {log: m => t.diagnostic(m)})({...pending, rows: pending.rows.filter(r => r.id === interaction)});
  const initial = await request(owner.client, 'events_request', {channel_id:'channel05_' + channelId,after_revision:'18446744073709551615'}, 'events_response');
  const session = await request(owner.client, 'start_request', {channel_id: 'channel05_' + channelId}, 'session_response');
  browser = await chromium.launch({channel: 'msedge', headless: true, args: ['--autoplay-policy=no-user-gesture-required']});
  const page = await browser.newPage();
  const sdk=(await build({entryPoints:[fileURLToPath(import.meta.resolve('@pulchra/standard-library/activities'))],bundle:true,write:false,platform:'browser',format:'iife',globalName:'ActivitySdk'})).outputFiles[0].text;
  await page.addScriptTag({content:sdk});
  let sendTail = Promise.resolve();
  await page.exposeFunction('sendSignal', signal => {
    const next = sendTail.then(() => request(owner.client, 'signal_request', {call_id: session.call_id, channel_id: session.channel_id, generation: session.generation, sender: session.local_participant, ...signal}, 'ack_response'));
    sendTail = next.catch(() => {}); return next;
  });
  await page.evaluate(configuration => {
    const pc = new RTCPeerConnection(configuration); window.pc = pc; window.candidates = [];
    const activity = new window.ActivitySdk.CallActivity(pc, () => {window.activityPage = activity.page;});
    window.activityRequest = (method,args={}) => activity.request(method,args);
    const video = document.createElement('video'); video.autoplay = true; video.srcObject = new MediaStream(); document.body.append(video);
    pc.ontrack = event => {video.srcObject.addTrack(event.track); void video.play();};
    pc.onicecandidate = e => {if (e.candidate) void window.sendSignal({recipient: window.remote, signal_kind: 'ice_candidate', payload: {candidate: e.candidate.toJSON()}});};
    window.accept = async signal => {
      if (signal.signal_kind === 'offer') {
        window.remote = signal.sender; await pc.setRemoteDescription(signal.payload.description);
        for (const candidate of window.candidates.splice(0)) await pc.addIceCandidate(candidate);
        await pc.setLocalDescription(await pc.createAnswer());
        await window.sendSignal({recipient: signal.sender, signal_kind: 'answer', payload: {description: pc.localDescription.toJSON()}});
      } else if (signal.signal_kind === 'ice_candidate') {
        if (pc.remoteDescription) await pc.addIceCandidate(signal.payload.candidate); else window.candidates.push(signal.payload.candidate);
      }
    };
  }, session.rtc_configuration);
  const joined = await invoke('music join');
  assert.match(joined.ephemeral_reply.action.body, /^Joined the configured music channel’s voice call/);
  const recovered = await request(bot.client, 'join_request', {channel_id: session.channel_id}, 'session_response');
  assert.equal(recovered.call_id, session.call_id, 'A repeated join must recover the active music session without resetting its signals.');
  console.info('MUSIC_ACCEPTANCE: command joined the native call');
  let revision = initial.next_revision;
  const stats = await until(async () => {
    const batch = await request(owner.client, 'signals_request', {after_revision: revision}, 'signals_response');
    for (const signal of batch.signals) {
      await page.evaluate(s => window.accept(s), signal);
    }
    revision = batch.next_revision;
    return page.evaluate(async () => [...(await window.pc.getStats()).values()].filter(r => r.type === 'inbound-rtp').map(({kind, framesDecoded, totalAudioEnergy}) => ({kind, framesDecoded, totalAudioEnergy})));
  }, stats => stats.some(r => r.kind === 'audio' && r.totalAudioEnergy > 0) && stats.some(r => r.kind === 'video' && r.framesDecoded > 5), 'radio reception');
  t.diagnostic(JSON.stringify(stats));
  console.info('MUSIC_ACCEPTANCE: receiver has audio energy and decoded video');
  const botPresence = async () => (await owner.client.community.realtimeSnapshot()).find(row => row.identity_id === client.authorId);
  await until(botPresence, row => row?.presence === 'busy', 'bot reports busy while in call', 5000);
  await page.waitForFunction(()=>window.activityPage?.title==='Music player');
  await t.test('native participant searches and queues an archived song', async () => {
    const activityResult=await page.evaluate(async()=>{
      const before=await window.activityRequest('state');
      const song=before.queue[2];
      const matches=await window.activityRequest('search',{q:song.title.slice(0,40)});
      const selected=matches.songs.find(s=>s.title===song.title&&s.artist===song.artist);
      if(!selected)throw new Error('Expected archived song in activity search');
      await window.activityRequest('remove',{audioSrc: selected.audioSrc});
      await window.activityRequest('enqueue',{audioSrc:selected.audioSrc,artist:selected.archiveArtist || selected.artist,album:selected.archiveAlbum || selected.album});
      const after=await window.activityRequest('state');
      return {requested:song,queued:after.queue[0]};
    });
    assert.equal(activityResult.queued.audioSrc,activityResult.requested.audioSrc);
    assert.equal(activityResult.queued.title,activityResult.requested.title);
    t.diagnostic('Native call participant searched and queued an archived song through the bot activity.');
  });
  // Keep the listener alive like Desktop does, while exercising the bot's own
  // renewal path beyond two native 90-second membership leases.
  const remote = await page.evaluate(() => window.remote);
  const sustainedUntil = Date.now() + 190000;
  let lastRenewal = 0;
  while (Date.now() < sustainedUntil) {
    if (Date.now() - lastRenewal >= 10000) {
      await request(owner.client, 'local_media_request', {call_id:session.call_id,generation:session.generation,microphone:true,camera:false,screen:false}, 'ack_response');
      await request(owner.client, 'signal_request', {call_id:session.call_id,channel_id:session.channel_id,generation:session.generation,sender:session.local_participant,
        recipient:remote,signal_kind:'media_state',payload:{microphoneEnabled:true,cameraEnabled:false,screenSharing:false}}, 'ack_response');
      lastRenewal = Date.now();
    }
    const details = await request(owner.client, 'details_request', {channel_id:session.channel_id}, 'details_response');
    assert.ok(details?.participants.some(p => p.identity_id === remote.identity_id && p.device_id === remote.device_id), 'bot remains in the call past lease expiry');
    const batch = await request(owner.client, 'signals_request', {after_revision:revision}, 'signals_response');
    for (const signal of batch.signals) await page.evaluate(s => window.accept(s), signal);
    revision = batch.next_revision;
    await delay(1000);
  }
  const sustainedStats = await page.evaluate(async () => [...(await window.pc.getStats()).values()].filter(r => r.type === 'inbound-rtp').map(({kind,framesDecoded,totalAudioEnergy}) => ({kind,framesDecoded,totalAudioEnergy})));
  assert.ok(sustainedStats.some(r => r.kind === 'video' && r.framesDecoded > stats.find(s => s.kind === 'video').framesDecoded + 100));
  assert.ok(sustainedStats.some(r => r.kind === 'audio' && r.totalAudioEnergy > stats.find(s => s.kind === 'audio').totalAudioEnergy));
  await until(botPresence, row => row?.presence === 'busy', 'bot stays busy through sustained call');
  t.diagnostic('Bot retained membership, presence, audio, and video for over three minutes.');
  await invoke('music leave');
  await until(() => request(owner.client, 'details_request', {channel_id: session.channel_id}, 'details_response'), details => !details || details.participants.length === 1, 'bot left');
  await until(botPresence, row => row?.presence === 'online', 'bot reports online after leaving', 5000);
});
