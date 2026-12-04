import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {communityFixture, id} from './helpers/community-fixture.mjs';
import {createClient} from '@pulchra/standard-library';
import {parseSetup} from '../.build/modules/community-builder/config.js';
import {CommunitySync} from '../.build/modules/community-builder/sync.js';

const setup = () => ({
  community: {name: 'Test community', description: 'Description', imageURL: './icon.png', backgroundImageURL: './background.png'},
  roles: [{name: 'Writers', permissions: ['viewChannels', 'sendMessages']}],
  categories: {General: {permissions: [{role: 'Writers', allow: ['viewChannels'], deny: ['shareMedia']}], channels: {
        Chat: {imageURL: '', description: '', mentionColor: '#AABBCC', permissions: [
            {role: 'Writers', allow: ['sendMessages', 'useBotCommands'], deny: []},
            {memberId: id(99), allow: [], deny: ['sendMessages']},
          ]},
      }}},
});

test('new layout opens /community and syncs named overrides and mention colors through the HTTP client', async t => {
  const config = setup(); config.community={name:'Test community',description:'Description'};
  const f = await communityFixture(config); t.after(f.close);
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw), route = req.url.split('/').at(-1);
      const routes = {'bot-commands':[f.client.command.request,body],'community-branding':[f.community.branding,body],query: [f.community.query, body.query], admin: [f.permission.admin, body], 'channel-settings': [f.channel.settings, body],
        command: [f.community.command, body.command]};
      assert.ok(routes[route], `Unexpected route: ${route}`);
      const [method, value] = routes[route];
      res.end(JSON.stringify(await method(value)));
    } catch (error) {res.writeHead(500).end(JSON.stringify({error: error.message}));}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  const client = createClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`, token: id(2), author_id: id(3), channel_id: id(11), community_access: true});
  const sync = section => f.module.sync({...f.context({section}), client});
  let card;
  await f.module.manage({client, replyPrivate: async value => {card = value.embedHtml;}});
  assert.match(card, /sync-permissions/);
  assert.doesNotMatch(card, /cannot be changed through the current Pulchra bot API/);
  await sync('all');
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.doesNotMatch(f.status(), /items processed|skipped/);
  assert.equal(f.settings.get(f.channels[0].channel_id).mention_color, '#aabbcc');
  assert.equal(f.settings.get(f.channels[0].channel_id).icon, `attachment05_${id(12)}`, 'blank image preserves existing icon');
  const writes = f.writes.filter(row => row.kind === 'set_overwrite');
  assert.equal(writes.length, 3);
  assert.deepEqual(writes.map(row => row.value), [{allow: '1', deny: '128'}, {allow: '2199023255554', deny: '0'}, {allow: '0', deny: '2'}]);
  assert.ok(f.writes.findIndex(row => row.kind === 'create_role') < f.writes.findIndex(row => row.kind === 'set_overwrite'));
  const baseline = await new CommunitySync(client, parseSetup(config), f.file, Date.now() + 60000, new URL('./uploads/', f.file)).assess();
  assert.equal(baseline.permissions.percent, 100);
  assert.equal(baseline.channels.percent, 100);
  assert.equal(baseline.community.percent, 100);
  assert.equal(baseline.community.blocked, 0);
  const count = f.writes.length;
  await sync('all');
  assert.equal(f.writes.length, count, 'second sync must make no duplicate writes');
  await sync('community');
  assert.doesNotMatch(f.status(), /unchanged/);
  assert.equal(f.writes.length, count);
});

test('permission placeholders preserve overrides, explicit empty grants remove only the named target', async t => {
  const config = setup(); delete config.community;
  const f = await communityFixture(config); t.after(f.close);
  await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  const count = f.writes.length;
  config.categories.General.permissions = [];
  config.categories.General.channels.Chat.permissions = [];
  config.categories.General.channels.Chat.mentionColor = '';
  await f.save(config);
  await f.module.sync(f.context({section: 'all'}));
  assert.equal(f.writes.length, count);
  assert.equal(f.settings.get(f.channels[0].channel_id).mention_color, '#aabbcc');
  config.categories.General.channels.Chat.permissions = [{role: 'Writers', allow: [], deny: []}];
  await f.save(config);
  await f.module.sync(f.context({section: 'permissions'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(f.writes.at(-1).value, null);
  const channelAccess = f.access.get(id(11));
  assert.equal(channelAccess.overrides.size, 1);
  assert.ok(channelAccess.overrides.has(`member:${id(99)}`));
});

test('invalid new fields fail before writes; missing roles and native refusals remain visible', async t => {
  const config = setup(); delete config.community;
  const f = await communityFixture(config); t.after(f.close);
  await f.module.sync(f.context({section: 'permissions'}));
  assert.match(f.status(), /Sync categories and channels first/);
  assert.equal(f.writes.length, 0);
  config.categories.General.permissions[0].role = 'Missing';
  await f.save(config);
  await f.module.sync(f.context({section: 'all'}));
  assert.match(f.status(), /Sync roles first/);
  assert.equal(f.writes.filter(row => row.kind === 'set_overwrite').length, 0);
  config.categories.General.permissions[0].role = 'Writers';
  await f.save(config); f.deny('set_overwrite');
  await f.module.sync(f.context({section: 'permissions'}));
  assert.match(f.status(), /Permission denied/);
  assert.equal(f.writes.filter(row => row.kind === 'set_overwrite').length, 0);
  f.deny(null);
  const nativeAdmin = f.permission.admin;
  let attempts = 0;
  f.permission.admin = async body => {
    if (body.kind === 'set_overwrite') {attempts++; throw Object.assign(new Error('stale revision'), {status: 409});}
    return nativeAdmin(body);
  };
  await f.module.sync(f.context({section: 'permissions'}));
  assert.match(f.status(), /community changed/);
  assert.equal(attempts, 1, 'conflicting writes must not be retried');
});

test('editing a synced channel binds the parent revision and preserves unrelated inherited overrides', async t => {
  const config = setup(); delete config.community;
  const f = await communityFixture(config); t.after(f.close);
  await f.module.sync(f.context({section: 'all'}));
  const parent = f.access.get(f.groups.find(row => row.name === 'General').channel_group_id.slice('channel_group05_'.length));
  const member = {target: {kind: 'member', id: id(100)}, value: {allow: '1', deny: '0'}, revision: '1'};
  parent.overrides.set(`member:${id(100)}`, member);
  const current = f.access.get(id(11)); current.synced = true;
  config.categories.General.channels.Chat.permissions = [{role: 'Writers', allow: ['sendMessages'], deny: []}];
  await f.save(config);
  await f.module.sync(f.context({section: 'permissions'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(f.writes.at(-1).expected_category_revision, parent.revision);
  assert.equal(current.synced, false);
  assert.deepEqual(current.overrides.get(`member:${id(100)}`), member);
});

test('setup schema accepts the actual file and rejects malformed colors, categories and overrides', async () => {
  const raw = JSON.parse(await readFile(new URL('../modules/community-builder/setup.json', import.meta.url), 'utf8'));
  const actual = parseSetup(raw);
  assert.ok(actual.community);
  assert.deepEqual(actual.categories.map(group => [group.name, group.channels.map(channel => channel.name)]),
    Object.entries(raw.categories ?? raw.categores).map(([name, group]) => [name, Object.keys(group.channels)]));
  for (const permissions of ['3', ['sendMessages'], [{role: 'Writers', allow: ['typo']}], [{role: 'Writers', allow: ['viewChannels'], deny: ['viewChannels']}],
    [{role: 'Writers', memberId: id(9)}], [{memberId: 'invalid'}], [{role: 'Writers'}, {role: 'Writers'}]]) {
    const config = setup(); config.categories.General.permissions = permissions;
    assert.throws(() => parseSetup(config));
  }
  const color = setup(); color.categories.General.channels.Chat.mentionColor = 'red';
  assert.throws(() => parseSetup(color), /mentionColor/);
  assert.throws(() => parseSetup({categories: {General: {permissions: [], channels: {}, typo: true}}}), /Unsupported category/);
  assert.throws(() => parseSetup({categories: {Uncategorized: {permissions: [{role: 'Writers', allow: ['viewChannels']}], channels: {}}}}), /not a real category/);
});
