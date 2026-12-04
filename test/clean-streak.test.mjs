import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {embedTree, updateTree} from './helpers/embed-tree.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {slashCommands} from '@pulchra/standard-library/commands';
import {createClient} from '@pulchra/standard-library';
import {createCommandsHandler, registerCommands} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';

const id = n => n.toString(16).padStart(64, '0');
const DAY = 86400000;
const nodes = n => [n, ...n.children.flatMap(nodes)];
const fields = tree => Object.fromEntries(nodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value ?? '']));

test('production registers administrator settings and member management', async () => {
  const {commands} = await import('../.build/commands.js');
  assert.deepEqual(commands.filter(c => c.name.startsWith('clean_streak')).map(c => c.name).sort(), ['clean_streaks', 'clean_streaks manage']);
  assert.equal(commands.find(c => c.name === 'clean_streaks')?.requiredPermissions, '549755813888');
  assert.ok(commands.find(c => c.name === 'clean_streaks manage'));
  assert.ok(!commands.find(c => c.name === 'clean_streaks manage').requiredPermissions || commands.find(c => c.name === 'clean_streaks manage').requiredPermissions === '0');
});

async function fixture(t) {
  const {CleanStreakModule} = await import('../.build/modules/clean-streak.js');
  const root = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'clean-streak-')) + path.sep);
  t.after(() => rm(root, {recursive: true, force: true}));
  let now = Date.UTC(2026, 8, 30, 12), tree, failSend = false;
  const module = new CleanStreakModule(root, () => now), sent = [], previews = [];
  const client = {communityId: id(1),
    authorId: id(2),
    channelId: id(4),
    permission: {
      can: async () => true
    },
    channel: {
      listCommunity: async () => ({channels: [{id: id(4), name: 'general'}], nextCursor: null})
    },
    message: {
      sendEmbed: async (html, options) => {embedTree(html); sent.push({html, options}); if (failSend) {failSend = false; throw new Error('Uncertain send');} return {id: id(90)};}
    }};
  const open = async (admin = false, userId = id(3)) => module[admin ? 'settings' : 'manage']({client, userId, replyPrivate: async value => {tree = embedTree(value.embedHtml);}});
  const click = async (admin, step, options = {}, userId = id(3)) => {
    await module[admin ? 'updateSettings' : 'update']({client, userId, options: {...fields(tree), step, ...options},
      update: async value => {tree = updateTree(tree, value);}, replyPrivate: async value => {previews.push(embedTree(value.embedHtml));}});
  };
  const configure = async options => {await open(true); await click(true, 'save', {enabled: true, channel: id(4), ...options});};
  return {root, module, client, sent, previews, open, click, configure, tree: () => tree,
    saved: async () => JSON.parse(await readFile(new URL(`${id(1)}/state.json`, root), 'utf8')),
    now: () => now, advance: value => {now += value;}, failNextSend: () => {failSend = true;},
    restart: () => new CleanStreakModule(root, () => now)};
}

test('create backdated public and private streaks, reach milestones, restart, reset and delete', async t => {
  const f = await fixture(t);
  await f.configure({announce_losses: true});
  await f.open();
  await f.click(false, 'create', {name: 'No smoking', start_date: '2026-09-24', public: true});
  let streak = Object.values((await f.saved()).streaks)[0];
  assert.equal(streak.name, 'No smoking'); assert.equal(streak.startedAt, Date.UTC(2026, 8, 24));
  await f.click(false, 'create', {name: 'Private habit', start_date: '2026-09-24', public: false});
  assert.equal(Object.keys((await f.saved()).streaks).length, 2);
  await f.module.tick(f.client); assert.equal(f.sent.length, 0);
  f.advance(DAY); await f.restart().tick(f.client); await f.module.tick(f.client);
  assert.equal(f.sent.length, 1); assert.match(f.sent[0].html, /No smoking/); assert.match(f.sent[0].html, /7 days, 0 minutes/);
  assert.equal(f.sent[0].options.channelId, id(4));
  await f.open(); await f.click(false, 'reset', {streak_id: streak.id, streak_revision: String(streak.revision)});
  assert.match(JSON.stringify(f.tree()), /Restart this streak/);
  await f.click(false, 'confirm_reset', {streak_id: streak.id, streak_revision: String(streak.revision)});
  streak = (await f.saved()).streaks[streak.id]; assert.equal(streak.startedAt, f.now());
  await f.module.tick(f.client); assert.equal(f.sent.length, 2); assert.match(f.sent[1].html, /STREAK RESTARTED/);
  f.advance(7 * DAY); await f.module.tick(f.client); assert.equal(f.sent.length, 3);
  await f.open(); await f.click(false, 'delete', {streak_id: streak.id, streak_revision: String(streak.revision)});
  await f.click(false, 'confirm_delete', {streak_id: streak.id, streak_revision: String(streak.revision)});
  assert.equal((await f.saved()).streaks[streak.id], undefined);
});

test('privacy, ownership, stale actions and disabled settings protect streaks and queued announcements', async t => {
  const f = await fixture(t);
  await f.configure({announce_losses: true}); await f.open();
  await f.click(false, 'create', {name: 'Habit', start_date: '', public: true});
  const streak = Object.values((await f.saved()).streaks)[0], old = fields(f.tree());
  const before = await f.saved();
  await f.click(false, 'privacy', {streak_id: streak.id, public: false}, id(5));
  assert.deepEqual(await f.saved(), before);
  await f.open(false, id(5));
  assert.doesNotMatch(JSON.stringify(f.tree()), /Habit/);
  await f.click(false, 'confirm_delete', {streak_id: streak.id}, id(5));
  assert.deepEqual(await f.saved(), before);
  await f.open(); f.advance(7 * DAY); f.failNextSend();
  await assert.rejects(f.module.tick(f.client), /Uncertain send/);
  assert.equal((await f.saved()).pending.length, 1);
  await f.click(false, 'privacy', {streak_id: streak.id, public: false});
  assert.equal((await f.saved()).pending.length, 0);
  await f.restart().tick(f.client); assert.equal(f.sent.length, 1, 'A now-private streak is not retried');
  await f.click(false, 'confirm_reset', {...old, streak_id: streak.id});
  assert.equal((await f.saved()).streaks[streak.id].startedAt, before.streaks[streak.id].startedAt);
  await f.open(); await f.click(false, 'confirm_reset', {streak_id: streak.id});
  await f.module.tick(f.client); assert.equal(f.sent.length, 1, 'Private reset stays private');
  await f.configure({enabled: false}); await f.open();
  assert.equal(Object.keys((await f.saved()).streaks).length, 1);
  f.advance(14 * DAY); await f.module.tick(f.client); assert.equal(f.sent.length, 1);
  await f.configure({enabled: true}); await f.open();
  await f.click(false, 'privacy', {streak_id: streak.id, public: true});
  await f.module.tick(f.client); assert.equal(f.sent.length, 1, 'Enabling and publishing do not announce old milestones');
  f.advance(7 * DAY); await f.module.tick(f.client); assert.equal(f.sent.length, 2);
});

test('disabled module allows creation, privacy, restart and deletion without announcements', async t => {
  const f = await fixture(t);
  await f.configure({enabled: false, announce_losses: true}); await f.open();
  assert.ok(!nodes(f.tree()).find(n => n.id === 'new').attributes?.disabled);
  assert.ok(!nodes(f.tree()).some(n => n.id === 'refresh'));
  await f.click(false, 'new');
  assert.ok(nodes(f.tree()).some(n => n.id === 'create'));
  await f.click(false, 'create', {name: 'Disabled setup', start_date: '2026-09-24', public: true});
  const streak = Object.values((await f.saved()).streaks)[0];
  assert.equal(streak.name, 'Disabled setup');
  assert.ok(!nodes(f.tree()).find(n => n.id === 'reset-0').attributes?.disabled);
  await f.click(false, 'privacy', {streak_id: streak.id, public: false});
  await f.click(false, 'privacy', {streak_id: streak.id, public: true});
  await f.click(false, 'reset', {streak_id: streak.id});
  await f.click(false, 'confirm_reset', {streak_id: streak.id});
  assert.equal((await f.saved()).streaks[streak.id].startedAt, f.now());
  assert.equal((await f.saved()).pending.length, 0);
  f.advance(14 * DAY); await f.restart().tick(f.client); assert.equal(f.sent.length, 0);
  await f.configure({enabled: true}); await f.module.tick(f.client); assert.equal(f.sent.length, 0);
  await f.configure({enabled: false}); await f.open();
  await f.click(false, 'delete', {streak_id: streak.id}); await f.click(false, 'confirm_delete', {streak_id: streak.id});
  assert.equal(Object.keys((await f.saved()).streaks).length, 0);
});

test('management shows calendar duration through minutes and an immediate public switch', async t => {
  const f = await fixture(t); await f.open();
  await f.click(false, 'create', {name: 'Habit', start_date: '2025-07-27', public: false});
  assert.match(JSON.stringify(f.tree()), /1 year, 2 months, 3 days, 12 hrs, 0 minutes/);
  f.advance(65 * 60000); await f.open();
  assert.match(JSON.stringify(f.tree()), /1 year, 2 months, 3 days, 13 hrs, 5 minutes/);
  assert.match(JSON.stringify(f.tree()), /Since July 27, 2025 at 12:00 AM UTC/);
  let toggle = nodes(f.tree()).find(n => n.id === 'privacy-0');
  assert.equal(toggle.attributes.role, 'switch'); assert.equal(toggle.attributes['aria-checked'], 'false');
  assert.ok(toggle.events.click);
  await f.click(false, toggle.arguments.step, toggle.arguments);
  toggle = nodes(f.tree()).find(n => n.id === 'privacy-0');
  assert.equal(toggle.attributes['aria-checked'], 'true');
  assert.equal(Object.values((await f.saved()).streaks)[0].public, true);
  assert.doesNotMatch(JSON.stringify(f.tree()), /Make private|Make public/);
  const streak = Object.values((await f.saved()).streaks)[0];
  await f.click(false, 'confirm_reset', {streak_id: streak.id});
  assert.match(JSON.stringify(f.tree()), /0 minutes/);
  f.advance(60000); await f.open(); assert.match(JSON.stringify(f.tree()), /1 minute/);
});

test('calendar duration handles month ends, leap years and minute boundaries', async () => {
  const {cleanStreakDuration} = await import('../.build/modules/clean-streak/duration.js');
  for (const [start, end, expected] of [
    ['2026-01-31T10:20:30Z', '2026-02-28T10:20:30Z', '1 month, 0 minutes'],
    ['2026-01-31T10:20:30Z', '2026-02-28T10:20:29Z', '27 days, 23 hrs, 59 minutes'],
    ['2024-02-29T00:00:00Z', '2025-02-28T01:01:00Z', '1 year, 1 hr, 1 minute'],
    ['2026-09-30T12:00:45Z', '2026-09-30T12:01:44Z', '0 minutes'],
    ['2026-09-30T12:00:45Z', '2026-09-30T12:01:45Z', '1 minute'],
    ['1970-01-01T00:00:00Z', '1971-01-01T00:00:00Z', '1 year, 0 minutes'],
  ]) assert.equal(cleanStreakDuration(Date.parse(start), Date.parse(end)), expected);
});

test('announcement embeds show calendar durations without footer text and preserve reset minutes on retry', async t => {
  const f = await fixture(t); await f.configure({announce_losses: true}); await f.open();
  await f.click(false, 'create', {name: 'Habit', start_date: '2025-07-27', public: true});
  const streak = Object.values((await f.saved()).streaks)[0];
  f.advance(65 * 60000);
  await f.click(false, 'confirm_reset', {streak_id: streak.id});
  f.failNextSend(); await assert.rejects(f.module.tick(f.client), /Uncertain send/);
  assert.match(f.sent[0].html, /1 year, 2 months, 3 days, 13 hrs, 5 minutes/);
  assert.doesNotMatch(f.sent[0].html, /A fresh start|Every step forward/);
  f.advance(3600000); await f.restart().tick(f.client); assert.deepEqual(f.sent[0], f.sent[1]);
  await f.open(true); await f.click(true, 'preview_loss'); await f.click(true, 'preview_milestone');
  for (const preview of f.previews) {
    const text = nodes(preview).map(n => n.text).join(' ');
    assert.match(text, /7 days, 0 minutes/);
    assert.doesNotMatch(text, /A fresh start|Every step forward|One day at a time|Congratulations/);
  }
});

test('strict dates, bounded names, duplicate prevention, settings validation and private previews', async t => {
  const f = await fixture(t);
  await f.open(true); await f.click(true, 'save', {enabled: true});
  assert.match(JSON.stringify(f.tree()), /Choose an announcement channel/);
  await f.configure({announce_losses: true});
  const before = await f.saved();
  for (const milestone_days of [0, -1, 1.5, 3651, '7']) {
    await f.open(true); await f.click(true, 'save', {milestone_days}); assert.deepEqual(await f.saved(), before);
  }
  await f.click(true, 'preview_loss'); await f.click(true, 'preview_milestone');
  assert.equal(f.previews.length, 2); assert.equal(f.sent.length, 0); assert.deepEqual(await f.saved(), before);
  await f.open();
  for (const start_date of ['2026-02-30', '2026-10-01', '2026-9-01', 'bad', '1969-12-31']) {
    await f.click(false, 'create', {name: 'Habit', start_date, public: false});
    assert.deepEqual(await f.saved(), before);
  }
  await f.click(false, 'create', {name: 'x'.repeat(81), public: false}); assert.deepEqual(await f.saved(), before);
  await f.click(false, 'new'); assert.equal(fields(f.tree()).public, false);
  await f.click(false, 'create', {name: '<b>Habit</b>', start_date: '', public: false});
  const created = await f.saved(), stale = fields(f.tree());
  await f.click(false, 'create', {name: '<B>habit</B>', public: false}); assert.deepEqual(await f.saved(), created);
  await f.click(false, 'create', {name: 'Second', public: false});
  await f.click(false, 'create', {...stale, name: 'Duplicate request', public: false});
  assert.equal(Object.keys((await f.saved()).streaks).length, 2);
  await f.module.manage({client: {...f.client, communityId: id(99)}, userId: id(3), replyPrivate: async value => assert.doesNotMatch(value.embedHtml, /Habit|Second/)});
});

test('custom interval, no historical flood, identical retry after restart and startup scheduling', async t => {
  const f = await fixture(t);
  await f.configure({milestone_days: 2}); await f.open();
  await f.click(false, 'create', {name: 'Habit', public: true});
  f.advance(2 * DAY - 1); await f.module.tick(f.client); assert.equal(f.sent.length, 0);
  f.advance(1); f.failNextSend(); await assert.rejects(f.module.tick(f.client), /Uncertain send/);
  await f.restart().tick(f.client);
  assert.deepEqual(f.sent[0], f.sent[1]); assert.equal((await f.saved()).pending.length, 0);
  f.advance(20 * DAY);
  const stop = new AbortController(); t.after(() => stop.abort());
  await f.restart().start(f.client, {signal: stop.signal});
  assert.equal(f.sent.length, 3, 'Startup posts only the latest missed milestone'); assert.match(f.sent[2].html, /22 days, 0 minutes/);
  await f.configure({milestone_days: 3, announce_milestones: false});
  f.advance(30 * DAY); await f.module.tick(f.client); assert.equal(f.sent.length, 3);
  await f.configure({announce_milestones: true}); await f.module.tick(f.client); assert.equal(f.sent.length, 3);
  f.advance(2 * DAY); await f.module.tick(f.client); assert.equal(f.sent.length, 4); assert.match(f.sent[3].html, /1 month, 24 days, 0 minutes/);
});

test('maximum-size management pane remains within the production embed limit', async t => {
  const f = await fixture(t); await f.configure(); await f.open();
  for (let i = 0; i < 20; i++) await f.click(false, 'create', {name: `${i} ${'x'.repeat(76)}`, public: false});
  assert.equal(Object.keys((await f.saved()).streaks).length, 20);
  await f.click(false, 'create', {name: 'Over limit', public: false});
  assert.equal(Object.keys((await f.saved()).streaks).length, 20);
  assert.equal(fields(f.tree()).page, 1);
  await f.click(false, 'previous'); assert.equal(fields(f.tree()).page, 0);
  await f.click(false, 'next'); assert.equal(fields(f.tree()).page, 1);
});

test('silent tracking needs no channel, loss toggle suppresses resets, and disable works after lost channel access', async t => {
  const f = await fixture(t);
  await f.configure({channel: '', announce_losses: false, announce_milestones: false}); await f.open();
  await f.click(false, 'create', {name: 'Habit', public: true});
  const streak = Object.values((await f.saved()).streaks)[0];
  f.advance(7 * DAY); await f.click(false, 'confirm_reset', {streak_id: streak.id});
  await f.module.tick(f.client); assert.equal(f.sent.length, 0);
  await f.configure({announce_losses: true}); await f.open();
  for (let i = 0; i < 2; i++) {f.advance(DAY); await f.click(false, 'confirm_reset', {streak_id: streak.id});}
  await f.module.tick(f.client); assert.equal(f.sent.length, 2, 'Each failed run has its own loss announcement');
  f.client.permission.can = async () => false;
  await f.configure({enabled: false}); assert.equal((await f.saved()).enabled, false);
});

test('background timer posts milestones without commands or messages, and abort cancels it', {timeout: 5000}, async t => {
  const f = await fixture(t), stop = new AbortController(); t.after(() => stop.abort());
  await f.configure(); await f.open(); await f.click(false, 'create', {name: 'Habit', public: true});
  const delivered = Promise.withResolvers(), send = f.client.message.sendEmbed;
  f.client.message.sendEmbed = async (...args) => {const receipt = await send(...args); delivered.resolve(); return receipt;};
  t.mock.timers.enable({apis: ['setTimeout']});
  await f.module.start(f.client, {signal: stop.signal});
  f.advance(7 * DAY); t.mock.timers.tick(30000); await delivered.promise;
  assert.equal(f.sent.length, 1);
  stop.abort(); f.advance(7 * DAY); t.mock.timers.tick(60000);
  // Await any in-progress tick's state write before checking the persisted queue.
  await f.open(); assert.equal(f.sent.length, 1);
});

test('production HTTP dispatch: settings, private management, announcements and deletion', {timeout: 15000}, async t => {
  const f = await fixture(t), stop = new AbortController(), requests = [];
  let tree, catalog, serverError;
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw); requests.push({url: req.url, body});
      const reply = value => {res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));};
      if (req.url.endsWith('/native/admin')) return reply({kind: 'inspection', access: {effective: '549755814019', denial: null}});
      if (req.url.endsWith('/native/query')) return reply({kind: 'channels', args: {value: {rows: [{channel_id: `channel05_${id(4)}`, name: 'general'}], next_cursor: null}}});
      if (req.url.endsWith('/native/bot-commands')) {
        if (body.kind === 'own_catalog') return reply({record: null});
        if (body.action?.kind === 'register') {catalog = body.action.commands; return reply({id: body.operation_id});}
        if (body.action?.kind === 'respond') {assert.equal(body.action.ephemeral, true); tree = embedTree(body.action.embed_html); return reply({id: body.operation_id});}
        if (body.kind === 'respond_interaction') {tree = updateTree(tree, body.embed_html ?? body.updates); return reply({id: id(91)});}
        if (body.kind === 'respond_interaction_ephemeral') {embedTree(body.embed_html); return reply({id: id(92)});}
      }
      if (req.url.endsWith('/messages')) {embedTree(body.embed_html); return reply({id: id(93)});}
      throw new Error(`Unexpected ${req.url}`);
    } catch (e) {serverError = e; res.writeHead(500).end();}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {stop.abort(); server.closeAllConnections(); server.close();});
  const client = createClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`, token: id(9), author_id: id(2), channel_id: id(4), community_access: true}, {signal: stop.signal});
  const commands = slashCommands(f.module), revision = await registerCommands(client, commands);
  const handle = createCommandsHandler(client, commands, revision);
  const interact = createInteractionsHandler(client, {'clean_streaks.settings': c => f.module.updateSettings(c), 'clean_streak.manage': c => f.module.update(c)});
  let sequence = 100;
  const invoke = async name => handle({next: String(++sequence), rows: [{id: id(sequence), actor: id(3), channel: id(4), action: {kind: 'invoke', bot: id(2), name, catalog_revision: revision, arguments: {}, expires_at_ms: Date.now() + 60000}}]});
  const click = async (button, args = {}) => {
    const node = nodes(tree).find(n => n.id === button);
    const action = node?.action ?? node?.events?.click;
    assert.ok(action, `Missing action ${button}`);
    await interact({next: String(++sequence), rows: [{id: id(sequence), actor: id(3), channel: id(4), action: {kind: 'interact', bot: id(2), action_id: action.id,
          arguments: {...fields(tree), ...node.arguments, ...args}, source: {post_id: id(80), revision: tree.revision, button: 0}, expires_at_ms: Date.now() + 60000}}]});
  };
  await invoke('clean_streaks'); await click('save', {enabled: true, channel: id(4), announce_losses: true});
  await click('preview-loss'); await click('preview-milestone');
  await invoke('clean_streaks manage'); await click('new');
  await click('create', {name: 'No smoking', start_date: '2026-09-24', public: true});
  await click('new'); await click('create', {name: 'Private habit', start_date: '2026-09-24', public: false});
  f.advance(DAY); await f.module.tick(client);
  await click('reset-0'); await click('confirm'); await f.module.tick(client);
  await click('privacy-0'); f.advance(7 * DAY); await f.module.tick(client);
  await click('delete-0'); await click('confirm');
  const posts = requests.filter(r => r.url.endsWith('/messages'));
  assert.equal(posts.length, 2); assert.ok(posts.every(p => p.body.channel_id === id(4)));
  assert.match(posts[0].body.embed_html, /New Milestone/); assert.match(posts[1].body.embed_html, /STREAK RESTARTED/);
  assert.ok(posts.every(p => !p.body.embed_html.includes('Private habit')));
  assert.equal(requests.filter(r => r.body.kind === 'respond_interaction_ephemeral').length, 2);
  assert.equal(catalog.length, 2); assert.equal(catalog.find(c => c.name === 'clean_streaks').required_permissions, '549755813888');
  assert.equal(Object.keys((await f.saved()).streaks).length, 1);
  assert.equal(serverError, undefined);
});
