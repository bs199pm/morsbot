import {accessPage} from './helpers/event-server.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DailyStreakModule} from '../.build/modules/daily-streak.js';
import {embedTree, updateTree} from './helpers/embed-tree.mjs';
import {slashCommands} from '@pulchra/standard-library/commands';
import {createClient} from '@pulchra/standard-library';
import {createCommandsHandler, registerCommands} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {runClient} from '@pulchra/standard-library';

const id = n => n.toString(16).padStart(64, '0');
const DAY = 86400000;
const nodes = n => [n, ...n.children.flatMap(nodes)];
const fields = tree => Object.fromEntries(nodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value ?? '']));
async function fixture(t) {
  const root = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'daily-streak-')) + path.sep);
  t.after(() => rm(root, {recursive: true, force: true}));
  let now = Date.UTC(2026, 8, 30, 12), tree, failSend = false, reactions = [], voiceEvents = [], voiceRevision = 0;
  const module = new DailyStreakModule(root, () => now), sent = [], previews = [], replies = [], calls = [];
  const client = {communityId: id(1),
    authorId: id(2),
    channelId: id(4),
    permission: {
      can: async () => true,
      admin: async () => ({kind: 'members', rows: [3, 5, 6, 7, 8].map(n => ({id: id(n), display_name: `Member ${n}`, state: 'active'})), next_cursor: null})
    },
    channel: {
      listCommunity: async () => ({channels: [{id: id(4), name: 'general'}], nextCursor: null}),
      settings: async ({channel_ids}) => ({kind: 'settings', rows: channel_ids.map(channel_id => ({channel_id, calling_enabled: true}))})
    },
    community: {
      query: async q => {
        const offset = Number(q.args.page.cursor ?? 0);
        return {kind: 'reactions', args: {value: {rows: reactions.slice(offset, offset + 2), next_cursor: offset + 2 < reactions.length ? String(offset + 2) : null}}};
      }
    },
    call: {
      request: async envelope => {
        calls.push(envelope); const {kind, args: {value}} = envelope.message;
        const result = kind === 'events_request' ? {events: voiceEvents.filter(e => Number(e.revision) > Number(value.after_revision)), next_revision: String(voiceRevision), resync_required: false, active_call: null}
          : kind === 'details_request' ? null : {extension: 'pulchra.calls.v1'};
        return {contract: 'calls_v1', message: {kind: kind.replace('_request', '_response'), args: {value: result}}};
      }
    },
    message: {
      sendEmbed: async (html, options) => {embedTree(html); sent.push({html, options}); if (failSend) {failSend = false; throw new Error('Uncertain send');} return {id: id(90)};}
    }};
  const open = async () => module.manage({client, replyPrivate: async value => {tree = embedTree(value.embedHtml);}});
  const action = async (step, options = {}) => {
    await open(); await module.update({client, userId: id(3), options: {...fields(tree), step, ...options},
      update: async value => {tree = updateTree(tree, value);}, replyPrivate: async value => {embedTree(value.embedHtml); previews.push(value.embedHtml);}});
  };
  return {root, module, client, sent, previews, replies, calls, open, action, tree: () => tree,
    saved: async () => JSON.parse(await readFile(new URL(`${id(1)}/state.json`, root), 'utf8')),
    now: () => now, advance: value => {now += value;}, midnight: () => {now = (Math.floor(now / DAY) + 1) * DAY;},
    setReactions: value => {reactions = value;}, failNextSend: () => {failSend = true;},
    voiceJoin: n => {voiceEvents.push({revision: String(++voiceRevision), channel_id: `channel05_${id(4)}`, participant: {identity_id: `profile05_${id(n)}`}, event_kind: 'joined'});},
    command: (action, user = id(3), days) => module[action]({client, options: {user, days}, replyPrivate: async value => {replies.push(value);}}),
    message: n => module.onMessage({authorId: id(n), createdAt: now}, client),
    react: () => module.onReaction({channelId: id(4), messageId: id(40)}, client),
  };
}

test('Daily Streaks registers its management and administrator commands in production', async () => {
  const {commands} = await import('../.build/commands.js');
  for (const name of ['daily_streak', 'daily_streak set', 'daily_streak pause', 'daily_streak unpause']) {
    const command = commands.find(command => command.name === name);
    assert.ok(command, `Missing /${name}`);
    assert.equal(command.requiredPermissions, '549755813888');
  }
});

test('message, reaction and voice activity earn once at UTC midnight; only new completed records announce', async t => {
  const f = await fixture(t), stop = new AbortController(); t.after(() => stop.abort());
  await f.action('save', {enabled: true, channel: id(4)});
  await f.module.start(f.client, {signal: stop.signal});
  await Promise.all([f.message(3), f.message(3)]);
  f.setReactions([
    {post_id: `post05_${id(40)}`, profile_id: `profile05_${id(7)}`, created_at_ms: String(f.now() - DAY)},
    {post_id: `post05_${id(41)}`, profile_id: `profile05_${id(8)}`, created_at_ms: String(f.now())},
    {post_id: `post05_${id(40)}`, profile_id: `profile05_${id(5)}`, created_at_ms: String(f.now())},
  ]);
  await f.react(); await f.react();
  const joined = {channel_id:id(4), resync_required:false, active_call:null, changes:[{id:id(80), type:'participant.joined', occurred_at_ms:String(f.now()), participant:{identity_id:'profile_'+id(6), device_id:'device_'+id(60)}}]};
  await f.module.onVoice(joined, f.client); await f.module.onVoice(joined, f.client);
  await f.message(2);
  assert.equal((await f.saved()).members[id(3)].current, 0, 'Credit waits for midnight');
  f.midnight(); await Promise.all([f.module.tick(f.client), f.module.tick(f.client)]);
  const state = await f.saved();
  assert.deepEqual(Object.keys(state.members).sort(), [3, 5, 6].map(id));
  assert.ok(Object.values(state.members).every(m => m.current === 1));
  assert.equal(f.sent.length, 0);
  await f.message(3); f.midnight(); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].current, 2);
  assert.equal(f.sent.length, 2, 'Inactive reaction-only and voice-only members lose their streaks');
  f.midnight(); await f.module.tick(f.client);
  assert.equal(f.sent.length, 3); assert.match(f.sent[2].html, />2<\/strong>/);
  assert.equal(f.sent[2].options.channelId, id(4));
  assert.equal((await f.saved()).members[id(3)].best, 2);
  for (let run = 0; run < 2; run++) {
    await f.message(3); f.midnight(); await f.module.tick(f.client);
    if (run) {await f.message(3); f.midnight(); await f.module.tick(f.client);}
    f.midnight(); await f.module.tick(f.client);
  }
  assert.equal(f.sent.length, 3, 'Shorter and tied streaks do not announce');
});

test('set, pause, unpause, disable and restart preserve the intended streaks', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4)});
  await f.command('set', 'Member 3', 12); await f.command('pause');
  f.advance(3 * DAY); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].current, 12);
  await f.message(3); f.midnight(); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].current, 13, 'Paused members still earn active days');
  await f.command('unpause'); f.midnight(); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].current, 13, 'Unpause grants the remaining partial day');
  f.midnight(); await new DailyStreakModule(f.root, f.now).tick(f.client);
  assert.equal(f.sent.length, 1); assert.match(f.sent[0].html, />13<\/strong>/);
  await f.command('set', id(3), 20);
  await f.action('save', {enabled: false});
  f.advance(5 * DAY); await f.message(3); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].current, 20);
  await f.action('save', {enabled: true}); f.midnight(); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].current, 20);
  f.midnight(); await f.module.tick(f.client); assert.equal(f.sent.length, 2);
  for (const days of [-1, 1.5, 1000001]) await f.command('set', id(3), days);
  assert.match(f.replies.at(-1), /whole streak length/);
  await f.command('set', 'missing', 4); assert.match(f.replies.at(-1), /active member from the picker/);
});

test('announcement toggle persists and selects every loss or only new record losses', async t => {
  const f = await fixture(t);
  await f.open(); assert.equal(fields(f.tree()).record_only, true);
  await f.action('save', {enabled: true, channel: id(4)});
  const lose = async days => {
    await f.command('set', id(3), days);
    f.midnight(); await f.module.tick(f.client);
    f.midnight(); await new DailyStreakModule(f.root, f.now).tick(f.client);
  };
  await lose(3); assert.equal(f.sent.length, 1);
  await f.action('save', {record_only: false, loss_threshold: 0});
  assert.equal((await f.saved()).recordOnly, false);
  await new DailyStreakModule(f.root, f.now).manage({client: f.client,
    replyPrivate: async value => assert.equal(fields(embedTree(value.embedHtml)).record_only, false)});
  await lose(1); assert.equal(f.sent.length, 2, 'Every-loss mode includes shorter streaks');
  await lose(3); assert.equal(f.sent.length, 3, 'Every-loss mode includes tied streaks');
  assert.equal((await f.saved()).members[id(3)].best, 3);
  f.midnight(); await f.module.tick(f.client); assert.equal(f.sent.length, 3, 'Zero is not a lost streak');
  await f.action('save', {record_only: true});
  await lose(1); await lose(3); assert.equal(f.sent.length, 3, 'Record-only mode excludes shorter and tied streaks');
  await lose(4); assert.equal(f.sent.length, 4);
  const before = await f.saved();
  await f.action('save', {record_only: 'false'});
  assert.deepEqual(await f.saved(), before, 'Invalid mode must not overwrite settings');
});

test('every-loss threshold excludes equal and shorter streaks, persists, and leaves record-only mode independent', async t => {
  const f = await fixture(t);
  await f.open(); assert.equal(fields(f.tree()).loss_threshold, 3);
  await f.action('save', {enabled: true, channel: id(4), record_only: false});
  const lose = async days => {
    await f.command('set', id(3), days);
    f.midnight(); await f.module.tick(f.client);
    f.midnight(); await new DailyStreakModule(f.root, f.now).tick(f.client);
  };
  await lose(2); await lose(3);
  assert.equal(f.sent.length, 0, 'Above 3 excludes both 2 and 3');
  assert.equal((await f.saved()).members[id(3)].current, 0);
  assert.equal((await f.saved()).members[id(3)].best, 3, 'Quiet losses still update records');
  await lose(4); assert.equal(f.sent.length, 1);
  await f.action('save', {loss_threshold: 6});
  await new DailyStreakModule(f.root, f.now).manage({client: f.client,
    replyPrivate: async value => assert.equal(fields(embedTree(value.embedHtml)).loss_threshold, 6)});
  await lose(6); assert.equal(f.sent.length, 1);
  await lose(7); assert.equal(f.sent.length, 2);
  await f.action('save', {record_only: true, loss_threshold: 100});
  await lose(8); assert.equal(f.sent.length, 3, 'Record-only mode ignores the every-loss threshold');
  const before = await f.saved();
  for (const loss_threshold of [-1, 1.5, '3', 1000001]) {
    await f.action('save', {loss_threshold});
    assert.deepEqual(await f.saved(), before, 'Invalid thresholds do not change settings');
  }
});

test('private preview, settings validation, stale writes and community isolation', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: ''}); assert.match(JSON.stringify(f.tree()), /Choose an announcement/);
  await f.open(); const old = fields(f.tree());
  await f.action('save', {enabled: true, channel: id(4)});
  await f.module.update({client: f.client, options: {...old, step: 'save'}, update: async patches => assert.match(patches[0].text, /Settings changed/)});
  const state = await f.saved();
  await f.action('preview'); assert.equal(f.previews.length, 1); assert.equal(f.sent.length, 0);
  assert.deepEqual(await f.saved(), state);
  assert.equal(nodes(embedTree(f.previews[0])).find(n => n.tag === 'member-name').attributes['data-member-id'], id(3));
  await f.module.manage({client: {...f.client, communityId: id(99)}, replyPrivate: async value => assert.equal(fields(embedTree(value.embedHtml)).enabled, false)});
});

test('management lists paused members, including zero-day streaks, and reflects unpause after restart', async t => {
  const f = await fixture(t);
  await f.command('set', id(3), 12);
  await f.command('pause', id(3));
  await f.command('pause', id(5));
  await f.command('set', id(6), 4);
  const pausedIds = tree => nodes(tree).filter(n => n.tag === 'member-name').map(n => n.attributes['data-member-id']);
  await f.open();
  assert.deepEqual(pausedIds(f.tree()), [id(3), id(5)]);
  assert.match(JSON.stringify(f.tree()), /12 days/);
  assert.match(JSON.stringify(f.tree()), /0 days/);
  const restarted = new DailyStreakModule(f.root, f.now);
  await restarted.manage({client: f.client, replyPrivate: async value => assert.deepEqual(pausedIds(embedTree(value.embedHtml)), [id(3), id(5)])});
  await f.command('unpause', id(3));
  await f.open(); assert.deepEqual(pausedIds(f.tree()), [id(5)]);
  await f.command('unpause', id(5));
  await f.open(); assert.deepEqual(pausedIds(f.tree()), []);
  assert.match(JSON.stringify(f.tree()), /None/);
  await restarted.manage({client: {...f.client, communityId: id(99)},
    replyPrivate: async value => assert.deepEqual(pausedIds(embedTree(value.embedHtml)), [])});
});

test('missed midnights settle on restart and uncertain loss delivery retries identical content once', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4)}); await f.message(3);
  f.advance(4 * DAY); f.failNextSend();
  await assert.rejects(f.module.tick(f.client), /Uncertain send/);
  assert.equal((await f.saved()).members[id(3)].current, 0);
  const restarted = new DailyStreakModule(f.root, f.now);
  await restarted.tick(f.client); await restarted.tick(f.client);
  assert.equal(f.sent.length, 2); assert.deepEqual(f.sent[0], f.sent[1]);
  assert.equal((await f.saved()).pending.length, 0);
});

test('UTC boundaries credit the preceding day before rollover and ignore already settled old events', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4)});
  f.advance(12 * 60 * 60 * 1000 - 1); await f.message(3);
  const before = f.now(); f.advance(1); await f.message(5); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].current, 1);
  assert.equal((await f.saved()).members[id(5)].current, 0);
  await f.module.onMessage({authorId: id(6), createdAt: before}, f.client);
  assert.equal((await f.saved()).members[id(6)], undefined);
  f.midnight(); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(5)].current, 1);
});

test('production HTTP client and dispatchers: configure, preview, target commands, activity and loss', {timeout: 15000}, async t => {
  const f = await fixture(t), stop = new AbortController(), requests = [];
  let tree, catalog, commandReply;
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw); requests.push({url: req.url, body});
      const reply = value => {res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));};
      if (req.url.endsWith('/native/admin')) return reply(body.kind === 'list_members' ? await f.client.permission.admin() : {kind: 'inspection', access: {effective: '549755814019', denial: null}});
      if (req.url.endsWith('/native/query')) return reply(body.query.kind === 'channels' ? {kind: 'channels', args: {value: {rows: [{channel_id: `channel05_${id(4)}`, name: 'general'}], next_cursor: null}}} : await f.client.community.query(body.query));
      if (req.url.endsWith('/native/calls')) return reply(await f.client.call.request(body));
      if (req.url.endsWith('/native/bot-commands')) {
        if (body.kind === 'own_catalog') return reply({record: null});
        if (body.action?.kind === 'register') {catalog = body.action.commands; return reply({id: body.operation_id});}
        if (body.action?.kind === 'respond') {assert.equal(body.action.ephemeral, true); commandReply = body.action.body; if (body.action.embed_html) tree = embedTree(body.action.embed_html); return reply({id: body.operation_id});}
        if (body.kind === 'respond_interaction') {tree = updateTree(tree, body.embed_html ?? body.updates); return reply({id: id(91)});}
        if (body.kind === 'respond_interaction_ephemeral') {embedTree(body.embed_html); return reply({id: id(92)});}
      }
      if (req.url.endsWith('/messages')) {embedTree(body.embed_html); return reply({id: id(93)});}
      throw new Error(`Unexpected ${req.url}`);
    } catch (e) {stop.abort(e); res.writeHead(500).end();}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {stop.abort(); server.closeAllConnections(); server.close();});
  const client = createClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`, token: id(9), author_id: id(2), channel_id: id(4), community_access: true}, {signal: stop.signal});
  const commands = slashCommands(f.module), revision = await registerCommands(client, commands);
  const handle = createCommandsHandler(client, commands, revision);
  const interact = createInteractionsHandler(client, {'daily_streak.manage': c => f.module.update(c)});
  let sequence = 100;
  const invoke = async (name, args = {}) => handle({next: String(++sequence), rows: [{id: id(sequence), actor: id(3), channel: id(4), action: {kind: 'invoke', bot: id(2), name, catalog_revision: revision, arguments: args, expires_at_ms: Date.now() + 60000}}]});
  const click = async (step, args = {}) => interact({next: String(++sequence), rows: [{id: id(sequence), actor: id(3), channel: id(4), action: {kind: 'interact', bot: id(2), action_id: 'daily_streak.manage', arguments: {...fields(tree), step, ...args}, source: {post_id: id(80), revision: tree.revision, button: 0}, expires_at_ms: Date.now() + 60000}}]});
  await invoke('daily_streak'); await click('save', {enabled: true, channel: id(4)}); await click('preview');
  await invoke('daily_streak set', {user: id(3), days: 10}); assert.match(commandReply, /10 days/);
  await invoke('daily_streak pause', {user: id(3)}); assert.match(commandReply, /Paused/);
  f.advance(2 * DAY); await f.module.tick(client); assert.equal((await f.saved()).members[id(3)].current, 10);
  await invoke('daily_streak unpause', {user: id(3)});
  await f.module.onMessage({authorId: id(3), createdAt: f.now()}, client);
  f.midnight(); await f.module.tick(client); assert.equal((await f.saved()).members[id(3)].current, 11);
  f.midnight(); await f.module.tick(client); await f.module.tick(client);
  const posts = requests.filter(r => r.url.endsWith('/messages'));
  assert.equal(posts.length, 1); assert.equal(posts[0].body.channel_id, id(4)); assert.match(posts[0].body.embed_html, />11<\/strong>/);
  assert.equal(requests.filter(r => r.body.kind === 'respond_interaction_ephemeral').length, 1);
  assert.equal(catalog.length, 4); assert.ok(catalog.every(c => c.required_permissions === '549755813888'));
});

test('production event stream attributes messages and reactions to their members before UTC rollover', {timeout: 10000}, async t => {
  const f = await fixture(t), stop = new AbortController();
  await f.action('save', {enabled: true, channel: id(4)});
  const createdAt = f.now();
  f.setReactions([{post_id: `post05_${id(40)}`, profile_id: `profile05_${id(5)}`, created_at_ms: String(createdAt)}]);
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const reply = value => {res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));};
      if (req.url.endsWith('/native/query')) {
        if (body.query.kind === 'reactions') return reply(await f.client.community.query(body.query));
        return reply({kind: body.query.kind, args: {value: {rows: body.query.kind === 'channels' ? [{channel_id: `channel05_${id(4)}`, name: 'general'}]
          : [{post_id: `post05_${id(40)}`, channel_id: `channel05_${id(4)}`, author_profile_id: `profile05_${id(3)}`, body: 'Hello', revision: '1', created_at_ms: String(createdAt)}], next_cursor: null}}});
      }
      if (req.url.endsWith('/native/replay/access')) return reply(accessPage([id(4)]));
      if (req.url.includes('/native/replay/')) return reply({cursor: 'baseline', resync_required: false, changes: []});
      if (req.url.endsWith('/native/admin')) return reply({kind: 'inspection', access: {effective: '549755814019', denial: null}});
      if (req.url.endsWith('/native/anonymous-channels')) return reply({rows: [{channel_id: `channel05_${id(4)}`, enabled: false}]});
      if (req.url.endsWith('/native/events')) {
        const subscription = body.subscriptions.findIndex(s => s.topic === 'messages');
        res.writeHead(200, {'Content-Type': 'text/event-stream'});
        res.write(`event: page\ndata: ${JSON.stringify({subscription, topic: 'messages', page: {cursor: 'activity', resync_required: false, changes: [
          {id: id(51), message_id: id(40), type: 'message.created'}, {id: id(52), message_id: id(40), type: 'reaction.added'}]}})}\n\n`); return;
      }
      throw new Error(`Unexpected ${req.url}`);
    } catch (e) {stop.abort(e); res.writeHead(500).end();}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {stop.abort(); server.closeAllConnections(); server.close();});
  await runClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`, token: id(9), author_id: id(2), channel_id: id(4), community_access: true}, {
    profile: {displayName: 'Streak test'},
    onMessage: async (message, client) => {assert.equal(message.createdAt, createdAt); await f.module.onMessage(message, client);},
    onReactionAdd: async (event, client) => {await f.module.onReaction(event, client); stop.abort();},
  }, {signal: stop.signal, log: () => {}});
  if (stop.signal.reason instanceof Error && stop.signal.reason.name !== 'AbortError') throw stop.signal.reason;
  f.midnight(); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].current, 1);
  assert.equal((await f.saved()).members[id(5)].current, 1);
});

test('startup timer runs the UTC rollover without voice API requests', {timeout: 5000}, async t => {
  const f = await fixture(t), stop = new AbortController(); t.after(() => stop.abort());
  await f.action('save', {enabled: true, channel: id(4)}); await f.message(3);
  f.advance(12 * 60 * 60 * 1000 - 30);
  await f.module.start(f.client, {signal: stop.signal}); f.advance(30);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal((await f.saved()).members[id(3)].current, 1);
  stop.abort(); const before = f.calls.length;
  assert.equal(f.calls.length, before);
});

test('voice resync credits timestamped current joins and ignores accompanying historical deltas', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled:true, channel:id(4)});
  const participant = n => ({identity_id:'profile_'+id(n), device_id:'device_'+id(n+20)});
  await f.module.onVoice({channel_id:id(4), resync_required:true,
    active_call:{call_id:'call_'+id(90), participant_states:[
      {participant:participant(3), joined_at_unix_ms:String(f.now())},
      {participant:participant(5), joined_at_unix_ms:String(f.now()-DAY)}]},
    changes:[{id:id(80), type:'participant.joined', occurred_at_ms:String(f.now()), participant:participant(7)}]}, f.client);
  f.midnight(); await f.module.tick(f.client);
  assert.deepEqual(Object.keys((await f.saved()).members), [id(3)]);
  assert.equal((await f.saved()).members[id(3)].current, 1);
  assert.equal(f.calls.length, 0);
});
