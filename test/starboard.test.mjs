import {accessPage} from './helpers/event-server.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {StarboardModule} from '../.build/modules/starboard.js';
import {slashCommands} from '@pulchra/standard-library/commands';
import {runClient} from '@pulchra/standard-library';
import {embedTree, updateTree} from './helpers/embed-tree.mjs';
import {runLocalEmbedScript} from './helpers/local-embed-script.mjs';

const id = n => n.toString(16).padStart(64, '0');
const nodes = node => [node, ...node.children.flatMap(nodes)];
const reaction = (user, emoji = '⭐', message = 10) => ({post_id: 'post05_' + id(message), profile_id: 'profile05_' + id(user), emoji});
const post = (message, channel = 5, author = 3) => ({post_id: 'post05_' + id(message), channel_id: 'channel05_' + id(channel),
  author_profile_id: 'profile05_' + id(author), body: '<script>hello</script> & welcome', content_warning: 'Spoilers', revision: '1'});

async function fixture(t) {
  const root = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'starboard-test-')) + path.sep);
  t.after(() => rm(root, {recursive: true, force: true}));
  const module = new StarboardModule(root), sent = [], privateReplies = [], deleted = [], queries = [];
  let reactions = [], tree, allowed = true, failSend = false;
  const posts = [post(10)];
  const client = {communityId: id(1),
    authorId: id(2),
    channelId: id(4),
    permission: {
      can: async () => allowed
    },
    member: {
      getName: async () => 'Ada'
    },
    channel: {
      listCommunity: async () => ({channels: [{id: id(5), name: 'general'}, {id: id(4), name: 'stars'}], nextCursor: null})
    },
    community: {
      query: async query => {
        queries.push(query);
        const rows = query.kind === 'reactions' ? reactions : posts.filter(row => row.channel_id === query.args.channel_id);
        const offset = Number(query.args.page.cursor ?? 0);
        return {kind: query.kind, args: {value: {rows: rows.slice(offset, offset + 2), next_cursor: offset + 2 < rows.length ? String(offset + 2) : null}}};
      }
    },
    asset: {
      get: async () => ({rows: [{id: 'ce_' + 'a'.repeat(28), name: 'sparkle'}], next: null})
    },
    message: {
      sendEmbed: async (html, options) => {
        embedTree(html); sent.push({html, options});
        if (failSend) {failSend = false; throw new Error('Uncertain send');}
        const messageId = id(90 + sent.length);
        posts.push({...post(90 + sent.length, Number.parseInt(options.channelId, 16), 2), body: '', revision: '7'});
        return {id: messageId};
      },
      delete: async (message, revision, options) => {deleted.push({message, revision, options}); posts.splice(posts.findIndex(row => row.post_id === 'post05_' + message), 1);}
    }};
  const open = async () => module.manage({client, replyPrivate: async content => {tree = embedTree(content.embedHtml);}});
  const action = async (step, options = {}) => {
    await open();
    const fields = Object.fromEntries(nodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value ?? '']));
    const before = structuredClone(tree);
    await module.update({id: id(52), userId: id(3), channelId: id(5), client, options: {...fields, step, ...options},
      replyPrivate: async content => {embedTree(content.embedHtml); privateReplies.push(content.embedHtml); assert.deepEqual(tree, before);},
      update: async value => {tree = updateTree(tree, value);}});
  };
  return {root, module, client, posts, sent, privateReplies, deleted, queries, action, open, tree: () => tree,
    saved: async () => JSON.parse(await readFile(new URL(id(1) + '/settings.json', root), 'utf8')),
    setReactions: value => {reactions = value;}, setAllowed: value => {allowed = value;}, failNextSend: () => {failSend = true;},
    react: (moduleOverride = module) => moduleOverride.onReaction({id: id(50), messageId: id(10), channelId: id(5)}, client)};
}

test('leaderboard counts successful unique reposts received, including removals, without counting stars or send retries', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4), threshold: 3, multiple: false, remove_below: true, emojis: '⭐'});
  f.setReactions([reaction(6), reaction(7), reaction(8), reaction(9)]);
  f.failNextSend();
  await assert.rejects(f.react(), /Uncertain send/);
  assert.deepEqual((await f.module.leaderboardEntries(f.client)).entries, []);
  await f.react(); await f.react();
  assert.deepEqual((await f.module.leaderboardEntries(f.client)).entries, [{id: id(3), score: 1, value: '1 repost'}]);
  f.setReactions([]); await f.react();
  assert.equal((await f.module.leaderboardEntries(f.client)).entries[0].score, 1);
  f.setReactions([reaction(6), reaction(7), reaction(8)]); await f.react();
  assert.equal((await new StarboardModule(f.root).leaderboardEntries(f.client)).entries[0].score, 1);
});

test('/starboard is registered with administrator-only access', async () => {
  const {commands} = await import('../.build/commands.js');
  const command = commands.find(command => command.name === 'starboard');
  assert.ok(command, '/starboard must be available in the production command catalog');
  assert.equal(command.requiredPermissions, '549755813888');
});

test('settings save all controls, resolve custom emojis, post a separate preview, reject stale writes and scope by community', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4), threshold: 4, multiple: true, remove_below: false, emojis: '⭐, 🌟 :sparkle: ⭐'});
  assert.deepEqual(await f.saved(), {enabled: true, channelId: id(4), threshold: 4, multiple: true, removeBelow: false, emojis: ['⭐', '🌟', 'ce_' + 'a'.repeat(28)]});
  const oldRevision = nodes(f.tree()).find(node => node.field?.name === 'revision').field.value;
  await f.action('preview');
  assert.equal(f.privateReplies.length, 1, 'Preview sends a new private embed');
  assert.equal(f.sent.length, 0, 'Preview never posts publicly');
  const preview = f.privateReplies[0], previewNodes = nodes(embedTree(preview));
  assert.equal(previewNodes.find(node => node.tag === 'member-name').attributes['data-member-id'], id(3));
  assert.equal(previewNodes.find(node => node.tag === 'formatted-message').children[0].text, post(10).body);
  assert.match(preview, /⭐ 4/);
  assert.match(preview, /From #general/);
  assert.doesNotMatch(preview, /at repost|Message aaaa|Sample member/);
  assert.match(preview, /Content warning: Spoilers/);
  assert.deepEqual(previewNodes.find(node => node.tag === 'img')?.image,
    {asset: {kind: 'member_avatar', member_id: id(3)}, alt: 'Author profile picture'});
  assert.doesNotMatch(JSON.stringify(f.tree()), /Sample member/, 'Settings stay separate');
  await f.action('save', {enabled: false});
  await f.module.update({client: f.client, options: {step: 'save', revision: oldRevision}, update: async value => assert.match(value[0].text, /Settings changed/)});
  const restarted = new StarboardModule(f.root);
  await restarted.manage({client: f.client, replyPrivate: async value => assert.equal(nodes(embedTree(value.embedHtml)).find(n => n.field?.name === 'enabled').field.value, false)});
  await restarted.manage({client: {...f.client, communityId: id(99)}, replyPrivate: async value => assert.equal(nodes(embedTree(value.embedHtml)).find(n => n.field?.name === 'threshold').field.value, 3)});
});

test('preview finds the latest text from its invoking member across pages, and handles no message', async t => {
  const f = await fixture(t);
  f.posts.splice(0, f.posts.length, post(20, 5, 7), {...post(19), body: ''},
    {...post(18), body: 'My latest message\nwith a second line'}, {...post(17), body: 'Older message'});
  await f.action('preview');
  assert.equal(f.privateReplies.length, 1);
  assert.match(f.privateReplies[0], /My latest message\nwith a second line/);
  assert.doesNotMatch(f.privateReplies[0], /Older message/);
  assert.equal(f.queries.length, 2);
  f.posts.splice(0, f.posts.length, post(20, 5, 7));
  await f.action('preview');
  assert.equal(f.privateReplies.length, 1, 'No placeholder is posted when the member has no message');
  assert.equal(f.sent.length, 0);
  assert.match(JSON.stringify(f.tree()), /Send a message in this channel/);
});

test('rejects invalid settings, missing destination, unavailable emojis and denied sends; allows removal in another channel', async t => {
  const f = await fixture(t);
  for (const [options, match] of [
    [{threshold: 0}, /whole-number/], [{threshold: 1.5}, /whole-number/], [{emojis: 'ordinary'}, /not an available emoji/],
    [{emojis: ''}, /between 1 and 20/], [{enabled: true, channel: ''}, /Choose a starboard channel/],
    [{emojis: ':missing:'}, /not an available emoji/],
  ]) {
    await f.action('save', options);
    assert.match(JSON.stringify(nodes(f.tree()).find(n => n.id === 'notice')), match);
  }
  f.setAllowed(false);
  await f.action('save', {enabled: true, channel: id(4)});
  assert.match(JSON.stringify(f.tree()), /Share media/);
  f.setAllowed(true);
  await f.action('save', {enabled: true, channel: id(8), remove_below: true});
  assert.equal((await f.saved()).channelId, id(8));
  assert.equal((await f.saved()).removeBelow, true);
});

test('repost lifecycle counts paginated reactions, deduplicates users, removes below threshold and reposts once on recrossing', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(8), threshold: 2, emojis: '⭐ 🌟'});
  f.setReactions([reaction(3), reaction(3, '🌟'), reaction(9, '❤️'), reaction(8, '⭐', 11)]);
  await f.react(); assert.equal(f.sent.length, 0);
  f.setReactions([reaction(3), reaction(3, '🌟'), reaction(9, '❤️'), reaction(4)]);
  await f.react(); await f.react();
  assert.equal(f.sent.length, 1); assert.equal(f.sent[0].options.channelId, id(8));
  assert.equal(f.sent[0].options.contentWarning, 'Spoilers');
  assert.match(f.sent[0].html, /&lt;script&gt;/); assert.match(f.sent[0].html, /\u2b50 2/);
  assert.ok(f.queries.some(query => query.kind === 'reactions' && query.args.page.cursor === '2'));
  const restarted = new StarboardModule(f.root);
  await f.react(restarted); assert.equal(f.sent.length, 1, 'Restart retains the repost mapping');
  await f.action('save', {channel: id(9)});
  f.setReactions([reaction(3)]); await f.react(restarted);
  assert.equal(f.deleted.length, 1); assert.equal(f.deleted[0].revision, 7, 'Use the current destination revision');
  assert.equal(f.deleted[0].options.channelId, id(8), 'Removal uses the persisted repost channel after restart');
  f.setReactions([reaction(3), reaction(4)]); await f.react(restarted);
  assert.equal(f.sent.length, 2); assert.notEqual(f.sent[0].options.operationId, f.sent[1].options.operationId);
  assert.equal(f.sent[1].options.channelId, id(9), 'New repost uses the newly configured destination');
});

test('multiple reactions mode, retain below threshold, disable and destination/bot loop prevention', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(8), threshold: 2, multiple: true, remove_below: false, emojis: '⭐ 🌟'});
  f.setReactions([reaction(3), reaction(3, '🌟'), reaction(3)]);
  await Promise.all([f.react(), f.react()]); assert.equal(f.sent.length, 1);
  assert.match(f.sent[0].html, /\u2b50 2/);
  f.setReactions([]); await f.react(); assert.equal(f.deleted.length, 0);
  await f.action('save', {enabled: false});
  const queryCount = f.queries.length; await f.react(); assert.equal(f.queries.length, queryCount);
  await f.action('save', {enabled: true});
  await f.module.onReaction({messageId: id(11), channelId: id(8), id: id(51)}, f.client);
  assert.equal(f.sent.length, 1);
  f.posts.push(post(11, 5, 2)); f.setReactions([reaction(3, '⭐', 11), reaction(4, '⭐', 11)]);
  await f.module.onReaction({messageId: id(11), channelId: id(5), id: id(52)}, f.client);
  assert.equal(f.sent.length, 1);
});

test('uncertain sends retry the identical stored content and operation ID across restart', async t => {
  const f = await fixture(t);
  await f.action('save', {enabled: true, channel: id(4), threshold: 1});
  f.setReactions([reaction(3)]); f.failNextSend();
  await assert.rejects(f.react(), /Uncertain send/);
  f.posts[0].body = 'Changed while offline';
  const restarted = new StarboardModule(f.root);
  await f.react(restarted);
  assert.deepEqual(f.sent[0], f.sent[1]);
});

test('shared selector saves a searched channel and rejects a stale directory in starboard', async t => {
  const f = await fixture(t);
  await f.open(); let tree = f.tree();
  const fields = () => Object.fromEntries(nodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value ?? '']));
  tree = runLocalEmbedScript(tree, {id: 'channel-query', type: 'input', values: {...fields(), query: 'stars'}}).tree;
  tree = runLocalEmbedScript(tree, {id: 'choose-0', type: 'click', values: {...fields(), query: 'stars'}}).tree;
  const options = {...fields(), step: 'save'};
  await f.module.update({client: f.client, options, update: async value => {tree = updateTree(tree, value);}});
  assert.equal((await f.saved()).channelId, id(4));
  const stale = {...fields(), step: 'save'};
  f.client.channel.listCommunity = async () => ({channels: [{id: id(7), name: 'aardvark'}, {id: id(5), name: 'general'}, {id: id(4), name: 'stars'}], nextCursor: null});
  f.module.invalidateChannels(f.client);
  await f.module.update({client: f.client, options: stale, update: async value => assert.match(value[0].text, /channel list changed/)});
  assert.equal((await f.saved()).channelId, id(4));
});

test('production stream: /starboard, save, preview, source-channel reactions, repost, removal and disable', {timeout: 10000}, async t => {
  const f = await fixture(t), stop = new AbortController(), sent = [], previews = [], deleted = [];
  t.after(() => stop.abort());
  let revision, tree, emit, subscriptions, reactions = [], liveRepost = null, updates = 0;
  const startup = id(4), source = id(5), destination = id(8), bot = id(2), user = id(3);
  const change = (n, type) => ({id: id(n), message_id: id(10), type});
  const interact = (step, n, extra = {}) => {
    const fields = Object.fromEntries(nodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value ?? '']));
    return {id: id(n), actor: user, channel: source, action: {kind: 'interact', bot, action_id: 'starboard.manage',
        arguments: {...fields, step, ...extra}, source: {post_id: id(80), revision: tree.revision, button: 0, element: step, event: 'click'}, expires_at_ms: Date.now() + 60000}};
  };
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const answer = value => {res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));};
      if (req.url.endsWith('/native/anonymous-channels')) return answer({rows: body.channel_ids.map(channel_id => ({channel_id, enabled: false}))});
      if (req.url.endsWith('/native/events')) {
        subscriptions = body.subscriptions;
        res.writeHead(200, {'Content-Type': 'text/event-stream'});
        emit = (topic, page) => res.write(`event: page\ndata: ${JSON.stringify({subscription: subscriptions.findIndex(s => s.topic === topic && s.channel_id === source), topic, page})}\n\n`);
        emit('commands', {next: '1', rows: [{id: id(50), actor: user, channel: source, action: {kind: 'invoke', bot, name: 'starboard', catalog_revision: revision, arguments: {}, expires_at_ms: Date.now() + 60000}}]}); return;
      }
      if(req.url.endsWith('/native/replay/access')) return res.end(JSON.stringify(accessPage([startup, source])));
      if (req.url.endsWith('/native/query')) {
        const q = body.query;
        const rows = q.kind === 'channels' ? [{channel_id: 'channel05_' + source, name: 'general'}, {channel_id: 'channel05_' + startup, name: 'stars'}]
          : q.kind === 'reactions' ? reactions : q.args.channel_id === 'channel05_' + source ? [post(10)] : liveRepost ? [liveRepost] : [];
        return answer({kind: q.kind, args: {value: {rows, next_cursor: null}}});
      }
      if (req.url.includes('/native/replay/')) return answer({cursor: 'baseline', resync_required: true, changes: []});
      if (req.url.endsWith('/changes')) return answer({event: 'snapshot', cursor: id(70), snapshot: {messages: []}});
      if (req.url.endsWith('/native/admin')) return answer({kind: 'inspection', access: {effective: '549755814019', denial: null}});
      if (req.url.endsWith('/native/assets')) return answer({id: user, display_name: 'Ada', username: 'ada', roles: []});
      if (req.url.endsWith('/native/bot-commands')) {
        if (body.kind === 'own_catalog') return answer({record: null});
        if (body.action?.kind === 'register') {revision = body.operation_id; return answer({id: revision});}
        if (body.action?.kind === 'respond') {
          assert.equal(body.action.ephemeral, true); tree = embedTree(body.action.embed_html); answer({id: body.operation_id});
          emit('interactions', {next: '1', rows: [interact('save', 51, {enabled: true, channel: destination, threshold: 2, emojis: '⭐ 🌟'})]}); return;
        }
        if (body.kind === 'respond_interaction') {
          tree = updateTree(tree, body.embed_html ?? body.updates); answer({id: id(90)});
          updates++;
          if (updates === 1) emit('interactions', {next: '2', rows: [interact('preview', 52)]});
          else {
            reactions = [reaction(3), reaction(4)];
            emit('messages', {cursor: 'disabled', changes: [change(63, 'reaction.added')], resync_required: false});
          }
          return;
        }
        if (body.kind === 'respond_interaction_ephemeral') {
          previews.push(body);
          assert.equal(body.interaction_id, id(52));
          assert.deepEqual(Object.keys(body).sort(), ['embed_html', 'interaction_id', 'kind']);
          assert.equal(updates, 1, 'Preview does not update its source');
          const previewNodes = nodes(embedTree(body.embed_html));
          assert.equal(previewNodes.find(node => node.tag === 'member-name').attributes['data-member-id'], user);
          assert.equal(previewNodes.find(node => node.tag === 'formatted-message').children[0].text, post(10).body);
          answer({id: id(92)});
          reactions = [reaction(3), reaction(3, '🌟')];
          emit('messages', {cursor: 'below', changes: [change(60, 'reaction.added')], resync_required: false});
          return;
        }
      }
      if (req.method === 'POST' && req.url.endsWith('/messages')) {
        sent.push(body); assert.equal(body.channel_id, destination); embedTree(body.embed_html);
        liveRepost = {...post(91, 8, 2), revision: '9'}; answer({id: id(91)});
        reactions = [reaction(3)]; emit('messages', {cursor: 'remove', changes: [change(62, 'reaction.removed')], resync_required: false}); return;
      }
      if (req.url.endsWith('/actions')) {
        deleted.push(body); assert.equal(body.kind, 'message.delete'); assert.equal(body.expected_revision, 9);
        assert.equal(body.channel_id, destination);
        assert.ok(req.url.endsWith('/channels/' + destination + '/actions'));
        liveRepost = null; answer({id: id(91)});
        emit('interactions', {next: '3', rows: [interact('save', 53, {enabled: false})]}); return;
      }
      assert.fail('Unexpected route ' + req.url);
    } catch (error) {stop.abort(error); res.writeHead(500).end();}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  const onReaction = async (event, client) => {
    await f.module.onReaction(event, client);
    if (event.id === id(60)) {
      assert.equal(sent.length, 0); reactions = [reaction(3), reaction(3, '🌟'), reaction(4)];
      emit('messages', {cursor: 'crossed', changes: [change(61, 'reaction.added')], resync_required: false});
    }
    if (event.id === id(63)) stop.abort();
  };
  await runClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`, token: id(6), author_id: bot, channel_id: startup, community_access: true},
    {profile: {displayName: 'Morsbot'}, commands: slashCommands(f.module), interactions: {'starboard.manage': context => f.module.update(context)},
      onMessage: () => {}, onReactionAdd: onReaction, onReactionRemove: onReaction},
    {signal: stop.signal, log: () => {}});
  if (stop.signal.reason instanceof Error && stop.signal.reason.name !== 'AbortError') throw stop.signal.reason;
  assert.ok(subscriptions.some(s => s.topic === 'messages' && s.channel_id === source));
  assert.equal(sent.length, 1); assert.equal(deleted.length, 1); assert.equal(updates, 2); assert.equal(previews.length, 1);
  assert.equal((await f.saved()).enabled, false);
});
