import {accessPage} from './helpers/event-server.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {LevelsModule} from '../.build/modules/levels.js';
import {thresholds, progress} from '../.build/modules/levels/curve.js';
import {embedTree, updateTree} from './helpers/embed-tree.mjs';
import {slashCommands} from '@pulchra/standard-library/commands';
import {createClient} from '@pulchra/standard-library';
import {createCommandsHandler, registerCommands} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {runClient} from '@pulchra/standard-library';

const id = n => n.toString(16).padStart(64, '0');
const nodes = n => [n, ...n.children.flatMap(nodes)];
const fields = tree => Object.fromEntries(nodes(tree).filter(n => n.field && n.field.value !== undefined).map(n => [n.field.name, n.field.value]));
async function fixture(t) {
  const root = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'levels-')) + path.sep);
  t.after(() => rm(root, {recursive: true, force: true}));
  let now = Date.UTC(2026, 9, 1, 12), tree, reactions = [], voice = [], failSend = false, sequence = 100;
  const module = new LevelsModule(root, () => now), sent = [], previews = [], replies = [], calls = [];
  const channels = [{id: id(4), name: 'general'}, {id: id(8), name: 'off-topic'}];
  const client = {communityId: id(1),
    authorId: id(2),
    channelId: id(4),
    permission: {
      can: async () => true,
      admin: async () => ({kind: 'members', rows: [3, 5, 6, 9].map(n => ({id: id(n), display_name: `Member ${n}`, state: 'active'})), next_cursor: null})
    },
    member: {
      get: async user => ({id: user, display_name: `Member ${parseInt(user, 16)}`, username: 'member', state: 'active', roles: user === id(9) ? [{kind: 'bot'}] : []})
    },
    channel: {
      listCommunity: async () => ({channels, nextCursor: null}),
      settings: async ({channel_ids}) => ({kind: 'settings', rows: channel_ids.map(channel_id => ({channel_id, calling_enabled: true}))})
    },
    community: {
      query: async q => {const offset = Number(q.args.page.cursor ?? 0); return {kind: 'reactions', args: {value: {rows: reactions.slice(offset, offset + 2), next_cursor: offset + 2 < reactions.length ? String(offset + 2) : null}}};}
    },
    call: {
      request: async envelope => {calls.push(envelope); const {kind, args: {value}} = envelope.message;
        return {message: {kind: kind.replace('_request', '_response'), args: {value: kind === 'details_request' ? {participant_states: voice.filter(v => v.channel === value.channel_id).map(({channel, ...v}) => v)} : {}}}};}
    },
    message: {
      sendEmbed: async (html, options) => {embedTree(html); sent.push({html, options}); if (failSend) {failSend = false; throw new Error('Uncertain send');} return {id: id(90)};}
    }};
  const open = () => module.manage({client, replyPrivate: async value => {tree = embedTree(value.embedHtml);}});
  const click = async (step, options = {}) => {await module.update({client, userId: id(3), options: {...fields(tree), step, ...options},
    update: async value => {tree = updateTree(tree, value);}, replyPrivate: async value => {previews.push(embedTree(value.embedHtml));}});};
  const action = async (step, options = {}) => {await open(); await click(step, options);};
  return {root, module, client, channels, sent, previews, replies, calls, open, action, click, tree: () => tree,
    saved: async () => JSON.parse(await readFile(new URL(`${id(1)}/state.json`, root), 'utf8')),
    now: () => now, advance: ms => {now += ms;}, failNextSend: () => {failSend = true;},
    setReactions: value => {reactions = value;}, setVoice: (users, channel = 4, joined = now) => {voice = users.map(n => ({channel: `channel05_${id(channel)}`, participant: {identity_id: `profile05_${id(n)}`}, joined_at_unix_ms: String(joined)}));},
    command: (action, xp, user = id(3), commandId = id(++sequence)) => module[action]({id: commandId, client, userId: id(3), options: {user, xp}, replyPrivate: async value => {replies.push(value); if (value.embedHtml) embedTree(value.embedHtml);}}),
    message: (n = 3, message = ++sequence, channel = 4, at = now) => module.onMessage({id: id(message), authorId: id(n), channelId: id(channel), createdAt: at}, client),
    react: (channel = 4) => module.onReaction({channelId: id(channel), messageId: id(40)}, client),
  };
}

test('production registers /levels configuration, progress, set and give with appropriate permissions', async () => {
  const {commands} = await import('../.build/commands.js');
  for (const name of ['levels', 'levels view', 'levels set', 'levels give']) {
    const command = commands.find(command => command.name === name);
    assert.ok(command, `Missing /${name}`);
    if (name !== 'levels view') assert.equal(command.requiredPermissions, '549755813888');
    else assert.notEqual(command.requiredPermissions, '549755813888');
  }
});

test('RuneScape formula preserves integer thresholds and exact level boundaries', () => {
  const table = thresholds();
  assert.deepEqual(table.slice(0, 10), [0, 83, 174, 276, 388, 512, 650, 801, 969, 1154]);
  assert.equal(table[49], 101333); assert.equal(table[98], 13034431);
  for (let n = 1; n < 99; n++) {assert.equal(progress(table[n]).level, n + 1); assert.equal(progress(table[n] - 1).level, n);}
  assert.equal(progress(200000000).next, null);
  assert.ok(thresholds(4)[49] > table[49]); assert.ok(thresholds(10)[49] < table[49]);
});

test('configure, preview, earn message/reaction XP, inspect, set and give; restart and exclusions', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4), excluded: JSON.stringify([id(8)]), message_xp: 40, reaction_xp: 5});
  assert.equal((await f.saved()).doubling, 7);
  await f.action('preview'); assert.equal(f.previews.length, 1); assert.equal(f.sent.length, 0);
  await Promise.all([f.message(3, 40), f.message(3, 40)]);
  await f.message(3, 41); await f.message(3, 42, 8); await f.message(9); await f.message(2);
  f.setReactions([3, 5, 9].map(n => ({post_id: `post05_${id(40)}`, profile_id: `profile05_${id(n)}`, emoji: 'star', created_at_ms: String(f.now())})));
  await f.react(); await f.react(); await f.react(8);
  assert.equal((await f.saved()).members[id(3)].xp, 85); assert.equal((await f.saved()).members[id(5)].xp, 5);
  assert.deepEqual(Object.keys((await f.saved()).members).sort(), [id(3), id(5)]);
  await f.module.tick(f.client); assert.equal(f.sent.length, 1); assert.match(f.sent[0].html, /Level 2/);
  assert.equal(f.sent[0].options.channelId, id(4));
  await f.command('view'); assert.match(f.replies.at(-1).embedHtml, /89 XP to the next level/);
  await f.command('set', 1000); await f.command('give', 154, 'Member 3');
  assert.match(f.replies.at(-1), /1,154 XP · Level 10/);
  await new LevelsModule(f.root, f.now).view({client: f.client, userId: id(3), options: {}, replyPrivate: async value => assert.match(value.embedHtml, /Level 10/)});
  const state = await f.saved(); await f.action('save', {enabled: false});
  await f.message(); await f.react(); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, state.members[id(3)].xp);
  await f.command('set', 0); assert.equal((await f.saved()).members[id(3)].xp, 0);
});

test('validation, stale settings, private drafts, grant replay and community isolation', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true}); assert.match(JSON.stringify(f.tree()), /Choose a level-up/);
  await f.action('save', {enabled: true, channel: id(4)});
  const before = await f.saved();
  for (const invalid of [{doubling: 0}, {message_xp: -1}, {voice_xp: 1.5}, {excluded: 'missing'}, {enabled: 'yes'}]) {
    await f.action('save', invalid); assert.deepEqual(await f.saved(), before);
  }
  await f.module.update({client: f.client, options: {step: 'save', revision: '0'}, update: async value => assert.match(value, /Settings changed/)});
  await f.action('preview', {enabled: false, message_xp: 999}); assert.deepEqual(await f.saved(), before);
  for (const xp of [-1, 1.5, 200000001]) {await f.command('set', xp); assert.match(f.replies.at(-1), /whole XP/);}
  await f.command('give', 10, id(3), id(999)); await f.command('give', 10, id(3), id(999));
  assert.equal((await f.saved()).members[id(3)].xp, 10);
  await f.command('set', 200000000); await f.command('give', 1); assert.match(f.replies.at(-1), /exceed/);
  await f.command('set', 10, id(9)); assert.match(f.replies.at(-1), /non-bot/);
  await f.module.manage({client: {...f.client, communityId: id(99)}, replyPrivate: async value => assert.equal(fields(embedTree(value.embedHtml)).enabled, false)});
});

const voiceSnapshot = (users, now, channel = 4) => ({channel_id:id(channel), resync_required:true, changes:[],
  active_call:{call_id:'call_'+id(70), participant_states:users.map(n => ({participant:{identity_id:'profile_'+id(n), device_id:'device_'+id(n+100)}, joined_at_unix_ms:String(now)}))}});
test('voice events award completed minutes, exclude bots/channels and clear state on suspension', async t => {
  const f = await fixture(t), stop = new AbortController(); t.after(() => stop.abort());
  await f.action('save', {enabled:true, channel:id(4), excluded:JSON.stringify([id(8)]), voice_xp:83});
  await f.module.start(f.client, {signal:stop.signal});
  await f.module.onVoice(voiceSnapshot([3,9], f.now()), f.client);
  f.advance(55000); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, 0);
  f.advance(5000); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, 83);
  assert.equal((await f.saved()).members[id(9)], undefined);
  await f.module.onVoice({channel_id:id(4), suspended:true}, f.client);
  f.advance(600000); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, 83);
  await f.module.onVoice(voiceSnapshot([3], f.now(), 8), f.client);
  f.advance(60000); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, 83);
  assert.equal(f.calls.length, 0);
});

test('announcement uncertainty retries the persisted operation and duplicate events survive restart', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4), message_xp: 83});
  await f.message(3, 40); f.failNextSend(); await assert.rejects(f.module.tick(f.client), /Uncertain/);
  const restarted = new LevelsModule(f.root, f.now);
  await restarted.onMessage({id: id(40), channelId: id(4), authorId: id(3), createdAt: f.now()}, f.client);
  await restarted.tick(f.client); await restarted.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, 83); assert.equal(f.sent.length, 2);
  assert.deepEqual(f.sent[0], f.sent[1]); assert.equal((await f.saved()).pending.length, 0);
  f.advance(8 * 86400000); await f.message(3, 40, 4, f.now() - 8 * 86400000);
  assert.equal((await f.saved()).members[id(3)].xp, 83);
});

test('curve changes preserve XP without announcing; excluded and disabled history stays uncredited', async t => {
  const f = await fixture(t);
  await f.command('set', 1000);
  await f.action('save', {enabled: true, channel: id(4), excluded: JSON.stringify([id(8)]), doubling: 10, reaction_xp: 100});
  assert.equal((await f.saved()).members[id(3)].xp, 1000);
  assert.equal((await f.saved()).pending.length, 0);
  await f.command('view'); assert.match(f.replies.at(-1).embedHtml, new RegExp(`Level ${progress(1000, 10).level}`));
  f.setReactions([{post_id: `post05_${id(40)}`, profile_id: `profile05_${id(5)}`, emoji: 'star', created_at_ms: String(f.now())}]);
  await f.react(8); assert.equal((await f.saved()).members[id(5)], undefined);
  await f.action('save', {enabled: false}); f.advance(1000);
  const disabledAt = f.now(); await f.message(5, 44);
  f.advance(1000); await f.action('save', {enabled: true, excluded: '[]'});
  await f.message(5, 44, 4, disabledAt); await f.react();
  assert.equal((await f.saved()).members[id(5)], undefined);
  await f.action('save', {message_xp: 0, reaction_xp: 0, voice_xp: 0}); await f.message(5);
  assert.equal((await f.saved()).members[id(5)], undefined);
});

test('voice restart and resync preserve earned fractions without crediting gaps', async t => {
  const f = await fixture(t), first = new AbortController(), second = new AbortController();
  t.after(() => {first.abort(); second.abort();});
  await f.action('save', {enabled:true, channel:id(4), voice_xp:10});
  await f.module.start(f.client, {signal:first.signal});
  await f.module.onVoice(voiceSnapshot([3], f.now()), f.client);
  f.advance(30000); await f.module.tick(f.client); first.abort();
  assert.equal((await f.saved()).members[id(3)].voiceMs, 30000);
  f.advance(3600000);
  const restarted = new LevelsModule(f.root, f.now); await restarted.start(f.client, {signal:second.signal});
  await restarted.onVoice(voiceSnapshot([3], f.now()-3600000), f.client);
  f.advance(30000); await restarted.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, 10);
  f.advance(3600000); await restarted.onVoice(voiceSnapshot([3], f.now()), f.client);
  await restarted.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, 10);
  assert.equal(f.calls.length, 0);
});

test('enabling voice XP during an observed call starts credit at the settings change', async t => {
  const f = await fixture(t), stop = new AbortController(); t.after(() => stop.abort());
  await f.module.start(f.client, {signal:stop.signal});
  await f.module.onVoice(voiceSnapshot([3], f.now()), f.client);
  f.advance(600000); await f.module.tick(f.client);
  await f.action('save', {enabled:true, channel:id(4), voice_xp:10});
  f.advance(60000); await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, 10);
  assert.equal(f.calls.length, 0);
});

test('disabling remains possible after announcement permission is revoked', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4)});
  f.client.permission.can = async () => false;
  await f.action('save', {enabled: false});
  assert.equal((await f.saved()).enabled, false);
});

test('level-up announcements and private previews use the featured member’s profile picture', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4), message_xp: 83});
  await f.message(5); await f.module.tick(f.client);
  const avatar = tree => nodes(tree).find(node => node.image?.asset?.kind === 'member_avatar');
  assert.equal(avatar(embedTree(f.sent[0].html))?.image.asset.member_id, id(5));
  await f.action('preview');
  assert.equal(avatar(f.previews[0])?.image.asset.member_id, id(3));
});

test('excluded channel selector adds/removes drafts, preserves settings, deduplicates and validates the directory', async t => {
  const f = await fixture(t);
  await f.open();
  assert.ok(!nodes(f.tree()).some(node => node.field?.label === 'Excluded channels'));
  await f.click('exclude_add', {exclude_choice: '1', message_xp: 42, enabled: true, choice: '0'});
  assert.deepEqual(JSON.parse(fields(f.tree()).excluded), [id(8)]);
  assert.equal(fields(f.tree()).message_xp, 42); assert.equal(fields(f.tree()).enabled, true);
  assert.equal(fields(f.tree()).choice, '0');
  await assert.rejects(f.saved(), {code: 'ENOENT'}, 'Adding changes only the draft');
  await f.click('exclude_add'); assert.deepEqual(JSON.parse(fields(f.tree()).excluded), [id(8)]);
  await f.click('exclude_remove', {excluded_id: id(8)}); assert.equal(fields(f.tree()).excluded, '[]');
  await f.click('exclude_add'); await f.click('save');
  assert.deepEqual((await f.saved()).excluded, [id(8)]); assert.equal((await f.saved()).channelId, id(4));
  await f.open(); await f.click('exclude_remove', {excluded_id: id(8)});
  assert.deepEqual((await f.saved()).excluded, [id(8)]);
  await f.click('save'); assert.deepEqual((await f.saved()).excluded, []);
  await f.open(); const before = await f.saved();
  await f.click('exclude_add', {exclude_choice: '1', exclude_directory_version: 'old'});
  assert.match(JSON.stringify(f.tree()), /channel list changed/);
  assert.deepEqual(await f.saved(), before);
  await f.action('save', {excluded: JSON.stringify([id(99)])}); assert.deepEqual(await f.saved(), before);
});

test('two selectors and a paginated exclusion list stay within embed limits with 500 channels', async t => {
  const f = await fixture(t);
  f.channels.splice(0, f.channels.length, ...Array.from({length: 500}, (_, n) => ({id: id(100 + n), name: `channel-${n.toString().padStart(3, '0')}`})));
  const excluded = f.channels.slice(0, 100).map(channel => channel.id);
  await f.action('save', {excluded: JSON.stringify(excluded)});
  assert.ok(Buffer.byteLength(f.tree().script.source) <= 16384);
  assert.equal(nodes(f.tree()).filter(node => node.arguments?.step === 'exclude_remove').length, 10);
  await f.click('exclude_page', {page: 9});
  assert.equal(nodes(f.tree()).find(node => node.arguments?.step === 'exclude_remove').arguments.excluded_id, excluded[90]);
  await f.click('exclude_remove', {excluded_id: excluded[90]}); await f.click('save');
  assert.deepEqual((await f.saved()).excluded, excluded.filter(id => id !== excluded[90]));
});

test('a selected channel deleted before saving can still be removed from the exclusion draft', async t => {
  const f = await fixture(t);
  await f.open(); await f.click('exclude_add', {exclude_choice: '1'});
  f.channels.pop(); f.module.invalidateChannels(f.client);
  await f.click('save'); assert.match(JSON.stringify(f.tree()), /no longer available/);
  await f.click('exclude_remove', {excluded_id: id(8)});
  assert.equal(fields(f.tree()).excluded, '[]');
  await f.click('save'); assert.deepEqual((await f.saved()).excluded, []);
});

test('production HTTP command and interaction dispatch completes the administrator/member flow', {timeout: 15000}, async t => {
  const f = await fixture(t), stop = new AbortController(), requests = [];
  let tree, catalog, response;
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw); requests.push({url: req.url, body});
      const reply = value => {res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));};
      if (req.url.endsWith('/native/admin')) return reply(body.kind === 'list_members' ? await f.client.permission.admin() : {kind: 'inspection', access: {effective: '549755814019', denial: null}});
      if (req.url.endsWith('/native/assets')) return reply(await f.client.member.get(body.member_id));
      if(req.url.endsWith('/native/replay/access')) return res.end(JSON.stringify(accessPage([id(4)])));
      if (req.url.endsWith('/native/query')) return reply({kind: 'channels', args: {value: {rows: f.channels.map(c => ({channel_id: `channel05_${c.id}`, name: c.name})), next_cursor: null}}});
      if (req.url.endsWith('/native/bot-commands')) {
        if (body.kind === 'own_catalog') return reply({record: null});
        if (body.action?.kind === 'register') {catalog = body.action.commands; return reply({id: body.operation_id});}
        if (body.action?.kind === 'respond') {assert.equal(body.action.ephemeral, true); response = body.action; if (response.embed_html) tree = embedTree(response.embed_html); return reply({id: body.operation_id});}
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
  const handle = createCommandsHandler(client, commands, revision), interact = createInteractionsHandler(client, {'levels.manage': c => f.module.update(c)});
  let sequence = 500;
  const invoke = (name, args = {}) => handle({next: String(++sequence), rows: [{id: id(sequence), actor: id(3), channel: id(4), action: {kind: 'invoke', bot: id(2), name, catalog_revision: revision, arguments: args, expires_at_ms: Date.now() + 60000}}]});
  const click = (step, args = {}) => interact({next: String(++sequence), rows: [{id: id(sequence), actor: id(3), channel: id(4), action: {kind: 'interact', bot: id(2), action_id: 'levels.manage', arguments: {...fields(tree), step, ...args}, source: {post_id: id(80), revision: tree.revision, button: 0}, expires_at_ms: Date.now() + 60000}}]});
  await invoke('levels'); await click('exclude_add', {exclude_choice: '1'});
  await click('save', {enabled: true, channel: id(4)}); await click('preview');
  await invoke('levels set', {user: id(3), xp: 80}); await invoke('levels give', {user: id(3), xp: 3});
  assert.match(response.body, /83 XP · Level 2/);
  await invoke('levels view', {user: id(3)}); assert.match(response.embed_html, /91 XP to the next level/);
  await f.module.tick(client);
  assert.equal(requests.filter(r => r.url.endsWith('/messages')).length, 1);
  assert.equal(requests.filter(r => r.body.kind === 'respond_interaction_ephemeral').length, 1);
  assert.equal(catalog.length, 4);
});

test('production event stream attributes messages and reactions to their members and awards XP through the native event stream', {timeout: 10000}, async t => {
  const f = await fixture(t), stop = new AbortController();
  await f.action('save', {enabled: true, channel: id(4)});
  const createdAt = f.now();
  f.setReactions([{post_id: `post05_${id(40)}`, profile_id: `profile05_${id(5)}`, emoji: 'star', created_at_ms: String(createdAt)}]);
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const reply = value => {res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));};
      if(req.url.endsWith('/native/replay/access')) return res.end(JSON.stringify(accessPage([id(4)])));
      if (req.url.endsWith('/native/query')) {
        if (body.query.kind === 'reactions') return reply(await f.client.community.query(body.query));
        return reply({kind: body.query.kind, args: {value: {rows: body.query.kind === 'channels' ? [{channel_id: `channel05_${id(4)}`, name: 'general'}]
          : [{post_id: `post05_${id(40)}`, channel_id: `channel05_${id(4)}`, author_profile_id: `profile05_${id(3)}`, body: 'Hello', revision: '1', created_at_ms: String(createdAt)}], next_cursor: null}}});
      }
      if (req.url.includes('/native/replay/')) return reply({cursor: 'baseline', resync_required: false, changes: []});
      if (req.url.endsWith('/native/assets')) return reply(await f.client.member.get(body.member_id));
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
  await f.module.tick(f.client);
  assert.equal((await f.saved()).members[id(3)].xp, 10);
  assert.equal((await f.saved()).members[id(5)].xp, 2);
});

