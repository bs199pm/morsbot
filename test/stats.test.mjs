import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {StatsModule} from '../.build/modules/stats.js';
import {LevelsModule} from '../.build/modules/levels.js';
import {embedTree} from './helpers/embed-tree.mjs';
import {createCommandsHandler} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {slashCommands, permissionMask} from '@pulchra/standard-library/commands';

const id = n => n.toString(16).padStart(64, '0');
const nodes = n => [n, ...n.children.flatMap(nodes)];
const fields = tree => Object.fromEntries(nodes(tree).filter(n => n.field?.value !== undefined).map(n => [n.field.name, n.field.value]));
async function fixture(t) {
  const root = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'stats-')) + path.sep);
  t.after(() => rm(root, {recursive: true, force: true}));
  let now = Date.UTC(2026, 9, 2, 23, 55), tree, sequence = 200, failSend = false, failCreate = false, reactions = [];
  const levels = new LevelsModule(new URL('levels/', root), () => now);
  const module = new StatsModule(new URL('stats/', root), levels, () => now);
  const channels = [], sent = [], previews = [], writes = [], tombstones = new Set();
  const overwrites = new Map(); let policy = 1;
  const client = {communityId: id(1),
    authorId: id(2),
    permission: {
      can: async () => true,
      admin: async args => {
        const target = {kind: 'role', id: 'protected:1', revision: '2'};
        if (args.kind === 'list_roles') return {kind: 'roles', rows: [{...target, kind: 'everyone', name: 'everyone'}]};
        if (args.kind === 'read_overwrites') {
          assert.deepEqual(args.target, target); assert.equal(args.scope.kind, 'channel');
          if (!overwrites.has(args.scope.id)) overwrites.set(args.scope.id, {revision: '4', synced: true,
            row: {target, revision: '3', value: {allow: permissionMask(['viewChannels', 'sendMessages']), deny: permissionMask(['shareMedia'])}}});
          const current = overwrites.get(args.scope.id);
          return {kind: 'overwrites', scope: args.scope, scope_revision: current.revision, synced: current.synced,
            category: {id: id(5), revision: '7'}, policy_revision: String(policy), can_manage: true, rows: [structuredClone(current.row)], next_cursor: null};
        }
        assert.equal(args.kind, 'set_overwrite');
        const current = overwrites.get(args.scope_id);
        assert.equal(args.expected_scope_revision, current.revision);
        assert.equal(args.expected_policy_revision, String(policy));
        assert.equal(args.expected_category_revision, current.synced ? '7' : null);
        assert.equal(args.expected_overwrite_revision, current.row.revision);
        assert.deepEqual(args.target, target);
        current.row.value = args.value; current.row.revision = String(Number(current.row.revision) + 1);
        current.revision = String(Number(current.revision) + 1); current.synced = false;
        writes.push(args); policy++;
        return {kind: 'saved'};
      }
    },
    member: {
      get: async user => ({state: 'active', display_name: user === id(3) ? 'Taylor' : 'alex', roles: user === id(9) ? [{kind: 'bot'}] : []}),
      getName: async user => user === id(3) ? 'Taylor' : 'alex'
    },
    channel: {
      listCommunity: async () => ({channels: [{id: id(4), name: 'awards'}], nextCursor: null}),
      settings: async args => {
        if (args.kind === 'read') return {kind: 'settings', rows: args.channel_ids.map(channel_id => ({channel_id, icon: null, icon_still: null,
            calling_enabled: channels.find(c => c.channel_id === channel_id).calling_enabled, nsfw_message: '', mention_color: null}))};
        assert.equal(args.kind, 'save');
        const row = channels.find(c => c.channel_id === args.channel_id);
        assert.equal(args.expected_revision, row.revision);
        writes.push(args); Object.assign(row, {name: args.name, calling_enabled: args.calling_enabled, revision: String(Number(row.revision) + 1)});
        return {kind: 'saved'};
      }
    },
    community: {
      query: async ({kind, args}) => {
        const all = kind === 'reactions' ? reactions : kind === 'channel_groups' ? [{channel_group_id: `channel_group05_${id(5)}`, name: 'Stats'}, {channel_group_id: `channel_group05_${id(6)}`, name: 'Other'}] : channels;
        const offset = Number(args.page.cursor ?? 0);
        return {kind, args: {value: {rows: structuredClone(all.slice(offset, offset + 2)), next_cursor: offset + 2 < all.length ? String(offset + 2) : null}}};
      },
      command: async ({kind, args}) => {
        writes.push({kind, ...args});
        assert.match(args.operation_id, /^op05_[a-f0-9]{64}$/);
        if (kind === 'create_channel') {
          assert.ok(!tombstones.has(args.channel_id));
          assert.ok(!channels.some(c => c.channel_id === args.channel_id));
          channels.push({...args, revision: '1', position: '0', calling_enabled: true});
          if (failCreate) {failCreate = false; throw new Error('Uncertain create');}
        } else {
          assert.equal(kind, 'set_channel_placement');
          const row = channels.find(c => c.channel_id === args.channel_id);
          assert.equal(args.expected_revision, row.revision);
          Object.assign(row, {channel_group_id: args.channel_group_id, position: args.position, revision: String(Number(row.revision) + 1)});
        }
        return {kind: 'committed',args:{receipt:{operation_id:args.operation_id,channel_id:args.channel_id}}};
      }
    },
    message: {
      sendEmbed: async (html, options) => {embedTree(html); sent.push({html, options}); if (failSend) {failSend = false; throw new Error('Uncertain send');} return {id: id(90)};}
    }};
  const open = async () => module.manage({client, replyPrivate: async value => {tree = embedTree(value.embedHtml);}});
  const click = async (step, options = {}) => module.update({client, userId: id(3), options: {...fields(tree), step, ...options},
    update: async html => {tree = embedTree(html);}, replyPrivate: async value => previews.push(embedTree(value.embedHtml))});
  return {root, levels, module, client, channels, overwrites, sent, previews, writes, open, click, tree: () => tree,
    now: () => now, advance: ms => {now += ms;}, failSend: () => {failSend = true;}, failCreate: () => {failCreate = true;},
    setReactions: value => {reactions = value;},
    remove: channel => {tombstones.add(channel.channel_id); channels.splice(channels.indexOf(channel), 1);},
    saved: async () => JSON.parse(await readFile(new URL(`stats/${id(1)}/state.json`, root), 'utf8')),
    xp: async () => JSON.parse(await readFile(new URL(`levels/${id(1)}/state.json`, root), 'utf8')),
    message: (user = 3, message = ++sequence, at = now) => module.onMessage({id: id(message), authorId: id(user), channelId: id(4), createdAt: at}, client),
  };
}

test('stats acceptance: configure, preview, count, create ordered channels, recreate, UTC reset and XP award', async t => {
  const f = await fixture(t);
  await f.open(); await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  await f.click('preview'); assert.equal(f.previews.length, 1); assert.equal(f.sent.length, 0);
  await Promise.all([f.message(3, 101), f.message(3, 101)]);
  await f.message(3, 102); await f.message(3, 103); await f.message(7); await f.message(9); await f.message(2);
  await f.module.tick(f.client);
  const ordered = () => [...f.channels].sort((a, b) => Number(a.position) - Number(b.position));
  assert.deepEqual(ordered().map(c => c.name), ['DAU: 2', 'Messages: 4', 'Top Yapper: Taylor']);
  assert.ok(f.channels.every(c => c.channel_group_id === `channel_group05_${id(5)}`));
  f.remove(ordered()[1]); await f.module.tick(f.client); assert.equal(f.channels.length, 3);
  f.advance(300000); await f.module.tick(f.client);
  assert.deepEqual(ordered().map(c => c.name), ['DAU: 0', 'Messages: 0', 'Top Yapper: None']);
  assert.equal((await f.xp()).members[id(3)].xp, 15);
  assert.equal(f.sent.length, 1); assert.equal(f.sent[0].options.channelId, id(4));
  assert.match(f.sent[0].html, /Top Yapper/); assert.match(f.sent[0].html, /15 XP/);
  assert.match(f.sent[0].html, /Oct 2, 2026/);
  assert.doesNotMatch(f.sent[0].html, /2026-10-02|Led the conversation/);
  assert.deepEqual(nodes(embedTree(f.sent[0].html)).find(n => n.image)?.image.asset, {kind: 'member_avatar', member_id: id(3)});
  const restarted = new StatsModule(new URL('stats/', f.root), new LevelsModule(new URL('levels/', f.root), f.now), f.now);
  await restarted.tick(f.client); assert.equal(f.sent.length, 1); assert.equal((await f.xp()).members[id(3)].xp, 15);
  assert.deepEqual((await restarted.leaderboardEntries(f.client)).entries, [{id: id(3), score: 1, value: '1 win'}]);
});

test('DAU includes reactions and voice, deduplicates people, excludes bots and carries live voice across UTC midnight', async t => {
  const f = await fixture(t);
  await f.open(); await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  await f.message(3);
  f.setReactions([3, 7, 9, 2].map(n => ({post_id: `post05_${id(50)}`, profile_id: `profile05_${id(n)}`, created_at_ms: String(f.now())})));
  await f.module.onReaction({channelId: id(4), messageId: id(50)}, f.client);
  const voice = users => ({channel_id: id(4), resync_required: true, changes: [], active_call: {call_id: `call_${id(60)}`,
    participant_states: users.map(n => ({participant: {identity_id: `profile_${id(n)}`, device_id: `device_${id(70 + n)}`}, joined_at_unix_ms: String(f.now())}))}});
  await f.module.onVoice(voice([7, 8, 9, 2]), f.client);
  await f.module.tick(f.client);
  assert.ok(f.channels.some(c => c.name === 'DAU: 3')); assert.ok(f.channels.some(c => c.name === 'Messages: 1'));
  f.advance(300000); await f.module.tick(f.client);
  assert.ok(f.channels.some(c => c.name === 'DAU: 2')); assert.ok(f.channels.some(c => c.name === 'Messages: 0'));
  await f.module.onVoice({...voice([]), suspended: true}, f.client);
  f.advance(86400000); await f.module.tick(f.client);
  assert.ok(f.channels.some(c => c.name === 'DAU: 0')); assert.equal(f.sent.length, 1, 'No winner on a day without messages');
});

test('uncertain channel creation and award delivery recover across restart without duplicate channels or XP', async t => {
  const f = await fixture(t);
  await f.open(); await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  f.failCreate(); await assert.rejects(f.module.tick(f.client), /Uncertain create/);
  const restarted = new StatsModule(new URL('stats/', f.root), f.levels, f.now);
  await restarted.tick(f.client); assert.equal(f.channels.length, 3);
  await f.message(); f.advance(300000); f.failSend();
  await assert.rejects(restarted.tick(f.client), /Uncertain send/);
  assert.equal((await f.xp()).members[id(3)].xp, 5);
  // The new day's messages must still be counted while yesterday's post is pending.
  await restarted.onMessage({id: id(999), authorId: id(7), channelId: id(4), createdAt: f.now()}, f.client);
  assert.equal((await f.saved()).messages[id(7)], 1);
  const again = new StatsModule(new URL('stats/', f.root), new LevelsModule(new URL('levels/', f.root), f.now), f.now);
  await again.tick(f.client);
  assert.equal((await f.xp()).members[id(3)].xp, 5);
  assert.deepEqual(f.sent[1], f.sent[0], 'The host sees the same operation ID and payload on retry');
  assert.equal((await f.saved()).pending.length, 0);
  assert.deepEqual((await again.leaderboardEntries(f.client)).entries, [{id: id(3), score: 1, value: '1 win'}]);
});

test('voice deltas keep a user active across midnight until their last device leaves', async t => {
  const f = await fixture(t);
  await f.open(); await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  const page = changes => ({channel_id: id(4), resync_required: false, active_call: null, changes});
  await f.module.onVoice({...page([]), resync_required: true}, f.client);
  const change = (type, device) => ({id: id(device + 100), type, occurred_at_ms: String(f.now()), channel_id: id(4), call_id: id(60), participant: {identity_id: `profile_${id(8)}`, device_id: `device_${id(device)}`}});
  await f.module.onVoice(page([change('participant.joined', 81), change('participant.joined', 82)]), f.client);
  await f.module.onVoice(page([change('participant.left', 81)]), f.client);
  f.advance(300000); await f.module.tick(f.client);
  assert.ok(f.channels.some(c => c.name === 'DAU: 1'));
  await f.module.onVoice(page([change('participant.left', 82)]), f.client);
  f.advance(86400000); await f.module.tick(f.client);
  assert.ok(f.channels.some(c => c.name === 'DAU: 0'));
});

test('settings validation, stable ties, rate calculation, late events and moving existing stat channels', async t => {
  const f = await fixture(t);
  await f.open(); await f.click('save', {enabled: true}); assert.match(JSON.stringify(f.tree()), /Choose an existing stats category/);
  await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  const saved = await f.saved();
  await f.click('save', {revision: '0'}); assert.match(JSON.stringify(f.tree()), /Settings changed/); assert.deepEqual(await f.saved(), saved);
  await f.message(7); await f.message(3); await f.module.tick(f.client);
  assert.ok(f.channels.some(c => c.name === 'Top Yapper: Taylor'), 'Ties use a stable member ID order');
  const channelIds = f.channels.map(c => c.channel_id);
  await f.open(); await f.click('save', {category: id(6), category_choice: '-1'}); await f.module.tick(f.client);
  assert.deepEqual(f.channels.map(c => c.channel_id), channelIds);
  assert.ok(f.channels.every(c => c.channel_group_id === `channel_group05_${id(6)}`));
  f.advance(300000); await f.message(7, 888, f.now() - 1);
  assert.deepEqual((await f.saved()).messages, {});
  await f.message(7, 889, f.now() + 1); assert.deepEqual((await f.saved()).messages, {});
  await f.module.tick(f.client); assert.equal(f.sent.length, 1);
});

test('Levels award receipt survives stats not saving its acknowledgement; fractional XP rounds down', async t => {
  const f = await fixture(t);
  await f.levels.manage({client: f.client, replyPrivate: async () => {}});
  await f.levels.update({client: f.client, options: {step: 'save', revision: '0', enabled: false, doubling: 7, message_xp: 3, reaction_xp: 2, voice_xp: 5, excluded: '[]'}, update: async () => {}});
  await f.open(); await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  await f.message(); f.advance(300000);
  // A crash after Levels commits but before Stats records the receipt.
  const day = Math.floor(f.now() / 86400000) - 1;
  assert.equal(await f.levels.awardTopYapper(f.client, day, id(3), 1), 1);
  await f.module.tick(f.client);
  assert.equal((await f.xp()).members[id(3)].xp, 1); assert.match(f.sent[0].html, /1 XP/);
});

test('scheduler runs immediately, aligns updates to five minutes and midnight, and stops on abort', async t => {
  const f = await fixture(t), timers = [];
  t.mock.method(globalThis, 'setTimeout', (_callback, delay) => {const timer = {delay, unref() {}}; timers.push(timer); return timer;});
  t.mock.method(globalThis, 'clearTimeout', () => {});
  const stop = new AbortController();
  await f.module.start(f.client, {signal: stop.signal}); assert.equal(timers.at(-1).delay, 300000);
  f.advance(299000);
  await f.module.start(f.client, {signal: stop.signal}); assert.equal(timers.at(-1).delay, 1000);
  stop.abort(); const count = timers.length;
  await f.module.start(f.client, {signal: stop.signal}); assert.equal(timers.length, count);
});

test('production registers admin /stats and routes settings, events, startup and cache invalidation', async t => {
  const {commands, stats, levels, dailyStreak, morsReply, starboard, polls, trials, cleanStreak, leaderboard} = await import('../.build/commands.js');
  const {default: bot} = await import('../bot.mjs');
  const calls = [], command = commands.find(c => c.name === 'stats');
  assert.equal(command.requiredPermissions, '549755813888');
  for (const method of ['manage', 'update', 'start', 'onMessage', 'onReaction', 'onVoice', 'invalidateChannels']) t.mock.method(stats, method, async () => {calls.push(method);});
  for (const module of [levels, dailyStreak, morsReply, starboard, polls, trials, cleanStreak, leaderboard]) {
    for (const method of ['start', 'onMessage', 'onReaction', 'onVoice', 'invalidateChannels']) if (typeof module[method] === 'function') t.mock.method(module, method, async () => {});
  }
  await bot.interactions['stats.manage']({}); await bot.onReady({communityId: id(1)}, {updateCommands:async()=>{}});
  await bot.onMessage({}, {}); await bot.onReactionAdd({messageId: id(1)}, {}); await bot.onVoice({}, {});
  bot.onAccess({}, {communityId: id(1)}); bot.onChannelChange({type: 'changed'}, {communityId: id(1)});
  assert.deepEqual(calls, ['update', 'start', 'onMessage', 'onReaction', 'onVoice', 'invalidateChannels', 'invalidateChannels']);
});

test('production command and interaction dispatch configures Stats and previews privately', async t => {
  const f = await fixture(t), replies = [];
  f.client.channelId = id(4);
  f.client.command = {request: async body => {replies.push(body); return {id: id(90)};}};
  await createCommandsHandler(f.client, slashCommands(f.module), id(99))({next: '1', rows: [{id: id(300), actor: id(3), channel: id(4),
    action: {kind: 'invoke', name: 'stats', bot: id(2), catalog_revision: id(99), arguments: {}, expires_at_ms: Date.now() + 60000}}]});
  const tree = embedTree(replies.at(-1).action.embed_html);
  for (const node of nodes(tree).filter(n => n.action)) assert.equal(node.action.required_permissions, '549755813888');
  const interact = createInteractionsHandler(f.client, {'stats.manage': c => f.module.update(c)});
  const invoke = (step, sequence, options = {}) => interact({next: String(sequence), rows: [{id: id(300 + sequence), actor: id(3), channel: id(4), action: {
        kind: 'interact', action_id: 'stats.manage', bot: id(2), source: {post_id: id(90), revision: id(99), button: 0},
        arguments: {...fields(tree), step, ...options}, expires_at_ms: Date.now() + 60000}}]});
  await invoke('save', 1, {enabled: true, category: id(5), channel: id(4)});
  assert.equal(replies.at(-1).kind, 'respond_interaction'); assert.equal((await f.saved()).category, id(5));
  await invoke('preview', 2); assert.equal(replies.at(-1).kind, 'respond_interaction_ephemeral');
  embedTree(replies.at(-1).embed_html); assert.equal(f.sent.length, 0);
});

test('Stats settings fit the private reply limit with 500 channels and both selectors', async t => {
  const f = await fixture(t);
  f.client.channel.listCommunity = async () => ({channels: Array.from({length: 500}, (_, n) => ({id: id(n + 1), name: `channel-${n + 1}`})), nextCursor: null});
  await f.module.manage({client: f.client, replyPrivate: async value => {
    embedTree(value.embedHtml);
    assert.ok(Buffer.byteLength(JSON.stringify({text: value.text, embed_html: value.embedHtml})) + 1024 <= 32768);
  }});
});

test('Stats defaults off, saves its toggle, pauses activity and awards, and resumes after restart', async t => {
  const f = await fixture(t);
  await f.open(); assert.equal(fields(f.tree()).enabled, false);
  await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  await f.message(); await f.module.tick(f.client);
  await f.click('save', {enabled: false}); assert.equal((await f.saved()).enabled, false);
  const paused = await f.saved(), writes = f.writes.length;
  f.advance(1000); await f.message(7);
  await f.module.onReaction({channelId: id(4), messageId: id(50)}, f.client);
  await f.module.onVoice({channel_id: id(4), resync_required: true, changes: [], active_call: {call_id: `call_${id(60)}`,
    participant_states: [{participant: {identity_id: `profile_${id(8)}`, device_id: `device_${id(81)}`}, joined_at_unix_ms: String(f.now())}]}}, f.client);
  f.advance(86400000);
  const restarted = new StatsModule(new URL('stats/', f.root), f.levels, f.now);
  await restarted.tick(f.client);
  assert.deepEqual(await f.saved(), paused); assert.equal(f.writes.length, writes); assert.equal(f.sent.length, 0);
  await restarted.manage({client: f.client, replyPrivate: async value => assert.equal(fields(embedTree(value.embedHtml)).enabled, false)});
  await f.open(); await f.click('save', {enabled: true});
  assert.deepEqual((await f.saved()).messages, {});
  await f.message(7, 999, f.now() - 1); assert.deepEqual((await f.saved()).messages, {});
  await f.message(7); await f.module.tick(f.client);
  assert.ok(f.channels.some(c => c.name === 'Messages: 1')); assert.equal(f.sent.length, 0);
});

test('Stats can be disabled when its destinations are no longer available', async t => {
  const f = await fixture(t);
  await f.open(); await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  f.client.permission.can = async () => false;
  f.client.channel.listCommunity = async () => ({channels: [], nextCursor: null});
  f.client.community.query = async ({kind}) => ({kind, args: {value: {rows: [], next_cursor: null}}});
  await f.click('save', {enabled: false});
  assert.equal((await f.saved()).enabled, false);
  assert.equal((await f.saved()).category, id(5)); assert.equal((await f.saved()).channel, id(4));
});

test('stat channels deny sending, disable calling, preserve unrelated permissions, and repair existing channels', async t => {
  const f = await fixture(t);
  await f.open(); await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  await f.module.tick(f.client);
  const check = () => {
    assert.equal(f.channels.length, 3);
    for (const row of f.channels) {
      assert.equal(row.calling_enabled, false);
      const permissions = f.overwrites.get(row.channel_id.slice('channel05_'.length));
      assert.equal(permissions.synced, false);
      assert.deepEqual(permissions.row.value, {allow: permissionMask(['viewChannels']), deny: permissionMask(['sendMessages', 'shareMedia'])});
    }
  };
  check();
  const writes = f.writes.length;
  await f.module.tick(f.client); assert.equal(f.writes.length, writes, 'Unchanged channels need no writes');
  f.channels[0].calling_enabled = true;
  const existing = f.overwrites.get(f.channels[0].channel_id.slice('channel05_'.length));
  existing.row.value.allow = permissionMask(['viewChannels', 'sendMessages']); existing.row.value.deny = permissionMask(['shareMedia']);
  await new StatsModule(new URL('stats/', f.root), f.levels, f.now).tick(f.client); check();
  f.remove(f.channels[1]); await f.module.tick(f.client); check();
});

test('Top Yapper wins settle before leaderboard snapshots and persist across days without counting quiet or disabled days', async t => {
  const f = await fixture(t);
  await f.open(); await f.click('save', {enabled: true, category: id(5), channel: id(4)});
  assert.deepEqual((await f.module.leaderboardEntries(f.client)).entries, []);
  await f.message(3); f.advance(300000);
  assert.deepEqual((await f.module.leaderboardEntries(f.client)).entries, [{id: id(3), score: 1, value: '1 win'}]);
  assert.equal(f.sent.length, 0, 'Reading the leaderboard queues the earned award without sending');
  await f.module.tick(f.client);
  await f.message(3); f.advance(86400000);
  await f.module.tick(f.client);
  assert.deepEqual((await f.module.leaderboardEntries(f.client)).entries, [{id: id(3), score: 2, value: '2 wins'}]);
  f.advance(86400000); await f.module.tick(f.client);
  await f.message(7); await f.open(); await f.click('save', {enabled: false}); f.advance(86400000);
  assert.deepEqual((await f.module.leaderboardEntries(f.client)).entries, [{id: id(3), score: 2, value: '2 wins'}]);
});
