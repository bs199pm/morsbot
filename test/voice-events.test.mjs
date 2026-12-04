import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {runClient} from '@pulchra/standard-library';
import {accessPage} from './helpers/event-server.mjs';
import {LevelsModule} from '../.build/modules/levels.js';
import {DailyStreakModule} from '../.build/modules/daily-streak.js';

const id = n => n.toString(16).padStart(64, '0');
test('one voice feed drives both production modules and stays idle beyond the former polling intervals', {timeout:40000}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'voice-events-'));
  const stop = new AbortController();
  t.after(() => {stop.abort(); return rm(directory, {recursive:true, force:true});});
  let now = Date.UTC(2026, 9, 1, 12), stream, subscriptions, opens = 0;
  const requests = [], handled = Promise.withResolvers(), ended = Promise.withResolvers();
  const roots = ['levels', 'daily'].map(name => pathToFileURL(path.join(directory, name) + path.sep));
  const initial = [
    {version:1, enabled:true, doubling:7, messageXp:10, reactionXp:2, voiceXp:5, channelId:id(4), excluded:[], revision:1, since:now, members:{}, seen:{}, pending:[]},
    {version:1, enabled:true, recordOnly:true, lossThreshold:3, channelId:id(4), revision:1, since:now, day:Math.floor(now / 86400000), members:{}, pending:[]},
  ];
  for (let n = 0; n < roots.length; n++) {
    await mkdir(new URL(id(1) + '/', roots[n]), {recursive:true});
    await writeFile(new URL(`${id(1)}/state.json`, roots[n]), JSON.stringify(initial[n]));
  }
  const levels = new LevelsModule(roots[0], () => now), daily = new DailyStreakModule(roots[1], () => now);
  const participant = {identity_id:'profile_'+id(5), device_id:'device_'+id(6)};
  const emit = (cursor, changes, resync_required = false) => stream.write(`event: page\ndata: ${JSON.stringify({
    subscription:subscriptions.findIndex(sub => sub.topic === 'voice'), topic:'voice',
    page:{cursor, channel_id:id(4), resync_required, active_call:null, changes}})}\n\n`);
  const change = (n, type) => ({id:id(n), type, channel_id:id(4), call_id:id(7), generation:'1', occurred_at_ms:String(now), participant});
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const bytes of req) raw += bytes;
    const body = JSON.parse(raw); requests.push(req.url);
    if (req.url.endsWith('/native/replay/access')) return res.end(JSON.stringify(accessPage([{id:id(4), message_eligible:false, calling_enabled:true, voice_eligible:true}])));
    if (req.url.endsWith('/native/assets')) return res.end(JSON.stringify({id:body.member_id, display_name:'Member', username:'member', state:'active', roles:[]}));
    if (req.url.endsWith('/native/events')) {
      opens++; assert.equal(body.recover, true);
      stream = res; subscriptions = body.subscriptions;
      assert.equal(subscriptions.filter(sub => sub.topic === 'voice').length, 1);
      res.writeHead(200, {'Content-Type':'text/event-stream'});
      emit('baseline', [], true);
      emit('joined', [change(8, 'participant.joined')]);
      return;
    }
    res.writeHead(500).end('{}');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  let client;
  const running = runClient({endpoint:`http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`,
    token:id(2), author_id:id(3), channel_id:null, community_access:true}, {
    profile:{displayName:'Voice events'},
    async onReady(value, options) {client = value; await levels.start(value, options); await daily.start(value, options);},
    async onVoice(page, value) {
      await levels.onVoice(page, value); await daily.onVoice(page, value);
      if (page.cursor === 'joined') handled.resolve();
      if (page.cursor === 'ended') ended.resolve();
    },
  }, {signal:stop.signal, log(){}});
  // Observe rejection immediately while the acceptance test waits for a page.
  running.catch(error => {handled.reject(error); ended.reject(error);});
  let phase = 'join';
  try {
    await Promise.race([handled.promise, delay(2000).then(() => {throw new Error('Join page was not handled: '+JSON.stringify(requests));})]);
    const idleRequests = requests.length;
    phase = 'idle';
    await delay(31000, undefined, {signal:stop.signal});
    assert.equal(requests.length, idleRequests, 'No five-second voice polls or 30-second directory scans');
    now += 61000;
    phase = 'leave';
    const leave = change(9, 'participant.left');
    emit('ended', [leave, leave]);
    await Promise.race([ended.promise, delay(2000).then(() => {throw new Error('Leave page was not handled: '+JSON.stringify(requests));})]);
    phase = 'levels tick';
    await Promise.race([levels.tick(client), delay(2000).then(() => {throw new Error('Levels tick stalled');})]);
    now = (Math.floor(now / 86400000) + 1) * 86400000;
    phase = 'daily tick'; await Promise.race([daily.tick(client), delay(2000).then(() => {throw new Error('Daily tick stalled');})]);
    const states = await Promise.all(roots.map(root => readFile(new URL(`${id(1)}/state.json`, root), 'utf8').then(JSON.parse)));
    assert.equal(states[0].members[id(5)].xp, 5);
    assert.equal(states[1].members[id(5)].current, 1);
    assert.equal(opens, 1);
    assert.ok(requests.every(url => !/native\/(calls|channel-settings|anonymous-channels|query|admin)$/.test(url)));
  } finally {
    stop.abort();
    await Promise.race([running, delay(2000).then(() => {throw new Error('Shutdown stalled during '+phase+': '+JSON.stringify(requests));})]);
  }
});
