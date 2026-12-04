import assert from 'node:assert/strict';
import test from 'node:test';
import {commands} from '../.build/commands.js';
import {communityFixture, sample, id} from './helpers/community-fixture.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createClient} from '@pulchra/standard-library';
import {parseSetup} from '../.build/modules/community-builder/config.js';
import {writeFile} from 'node:fs/promises';
import {CommunitySync} from '../.build/modules/community-builder/sync.js';
const nodes = tree => [tree, ...tree.children.flatMap(nodes)];
const resetArgs = f => nodes(f.tree()).find(node => node.id === 'confirm-reset').arguments;

test('role sync names an undelegable permission before writing any role, then succeeds with a supported plan', async t => {
  const f = await communityFixture({roles: [{name:'Readers', permissions:['viewChannels']},
    {name:'Admin', permissions:['viewChannels', 'removeMembers']}]});
  t.after(f.close);
  const admin = f.permission.admin;
  f.permission.admin = async body => {
    const result = await admin(body);
    return body.kind === 'list_roles'
      ? {...result, delegable_permissions: (BigInt(result.delegable_permissions) & ~(1n << 31n)).toString()}
      : result;
  };
  await f.module.sync(f.context({section:'roles'}));
  assert.match(f.status(), /Cannot sync role.*Admin.*removeMembers/);
  assert.equal(f.writes.length, 0, 'preflight must not leave earlier roles partially created');
  await f.save({roles:[{name:'Readers', permissions:['viewChannels']}, {name:'Admin', permissions:['viewChannels']}]});
  await f.module.sync(f.context({section:'roles'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(f.roles.filter(role => role.kind === 'custom').length, 2);
});

test('role icons sync through the builder, detect changes, and preserve unconfigured icons', async t => {
  const setup = {roles: [{name: 'Admin', imageURL: './role.gif'}]};
  const f = await communityFixture(setup); t.after(f.close);
  await writeFile(new URL('./role.gif', f.file), Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'));
  await f.module.sync(f.context({section: 'roles'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  const role = f.roles.find(row => row.name === 'Admin');
  assert.ok(role.icon_image);
  assert.equal(Object.hasOwn(role, 'icon_rgba'), false);
  const icon = role.icon_image;
  const sync = () => new CommunitySync(f.client, parseSetup(setup), f.file, Date.now() + 60000, new URL('./uploads/', f.file));
  assert.equal((await sync().assess()).roles.matched, 1);
  const count = f.writes.length;
  await f.module.sync(f.context({section: 'roles'}));
  assert.equal(f.writes.length, count);
  role.icon_image = '00'.repeat(4096);
  assert.equal((await sync().assess()).roles.percent, 50);
  await f.module.sync(f.context({section: 'roles'}));
  assert.equal(role.icon_image, icon);
  delete setup.roles[0].imageURL;
  setup.roles[0].description = 'Updated description';
  await writeFile(f.file, JSON.stringify(setup));
  await f.module.sync(f.context({section: 'roles'}));
  assert.equal(role.description, 'Updated description');
  assert.equal(role.icon_image, icon);
  setup.roles[0].imageURL = './invalid.png';
  await writeFile(new URL('./invalid.png', f.file), 'not an image');
  await writeFile(f.file, JSON.stringify(setup));
  const before = f.writes.length;
  await f.module.sync(f.context({section: 'roles'}));
  assert.match(f.status(), /Role icon must be/);
  assert.equal(f.writes.length, before);
  assert.throws(() => parseSetup({roles: [{name: 'Admin', imageURL: 12}]}), /Role.imageURL/);
});

test('Sync all creates categories before channels, then roles, and combines progress without duplicate writes', async t => {
  const setup = sample(); setup.roles = [{name: 'Players'}];
  const f = await communityFixture(setup); t.after(f.close);
  const all = nodes(f.tree()).find(node => node.id === 'sync-all');
  assert.ok(all, 'Sync all button is present');
  for (const section of ['categories', 'channels', 'roles']) {
    const button = nodes(f.tree()).find(node => node.id === `sync-${section}`);
    assert.equal(button.children.map(child => child.text).join(''), 'Sync');
    assert.equal(button.attributes['aria-label'], `Sync ${section}`);
  }
  await f.module.sync(f.context(all.arguments));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.doesNotMatch(f.status(), /Working|items processed|community-busy/);
  assert.ok(f.progressStates.length >= 2);
  assert.equal(f.roles.find(role => role.name === 'Players').kind, 'custom');
  const kinds = f.writes.map(write => write.kind);
  assert.equal(kinds.filter(kind => kind === 'set_channel_group_position').length, 1, 'new groups receive explicit ordering after creation');
  assert.deepEqual(f.writes.filter(write => write.kind === 'set_channel_placement').map(write => write.channel_id),
    [f.channels.find(channel => channel.name === 'Announcements').channel_id, f.channels.find(channel => channel.name === 'Chat').channel_id, f.channels.find(channel => channel.name === 'Anonymous').channel_id], 'channels receive placement in configuration order, moving existing channels only as needed');
  assert.ok(kinds.indexOf('create_channel_group') < kinds.indexOf('create_channel'));
  assert.ok(kinds.indexOf('create_channel') < kinds.indexOf('create_role'));
  const count = f.writes.length;
  await f.module.sync(f.context({section: 'all'}));
  assert.equal(f.writes.length, count);
});

test('Sync all stops after a failed section and a later click completes the remaining work', async t => {
  const setup = sample(); setup.roles = [{name: 'Players'}];
  const f = await communityFixture(setup); t.after(f.close);
  f.deny('create_channel');
  await f.module.sync(f.context({section: 'all'}));
  assert.match(f.status(), /Stopped/);
  assert.equal(f.progressStates.at(-1).values.sync_live, '');
  assert.equal(f.groups.filter(group => group.name === 'General').length, 1);
  assert.equal(f.roles.some(role => role.name === 'Players'), false);
  f.deny(null);
  await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(f.groups.filter(group => group.name === 'General').length, 1);
  assert.equal(f.roles.some(role => role.name === 'Players'), true);
});

test('/community opens a private administrator sync card', async () => {
  const command = commands.find(command => command.name === 'community');
  assert.ok(command, '/community must be registered');
  assert.equal(command.requiredPermissions, '549755813888');
  let reply;
  await command.execute({client: {}, replyPrivate: async value => {reply = value;}});
  for (const section of ['categories', 'channels', 'roles']) assert.match(reply.embedHtml, new RegExp(`sync-${section}`));
  assert.match(reply.embedHtml, /review-reset/);
  assert.match(reply.embedHtml, /progressbar/);
});

test('community buttons sync through the production HTTP client, preserve blanks and converge without duplicate writes', async t => {
  const f = await communityFixture(); t.after(f.close);
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw), route = req.url.split('/').at(-1);
      const map = {'bot-commands': [f.client.command.request, body], 'community-structure': [f.community.structure, Array.isArray(body) ? body.map(row => row.command) : body], query: [f.community.query, body.query], command: [f.community.command, body.command], admin: [f.permission.admin, body], 'channel-settings': [f.channel.settings, body], 'anonymous-channels': [f.channel.anonymousChannels, body], 'channel-icon-images': [f.asset.channelIconImages, body]};
      assert.ok(map[route], route);
      const [method, arg] = map[route];
      res.end(JSON.stringify(await method(arg)));
    } catch (error) {res.writeHead(500).end(JSON.stringify({error: error.message}));}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  const client = createClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`, token: id(2), author_id: id(3), channel_id: id(4), community_access: true});
  const sync = section => f.module.sync({...f.context({section}), client});
  await sync('channels');
  assert.match(f.status(), /Sync categories first/); assert.equal(f.writes.length, 0);
  await sync('categories');
  assert.doesNotMatch(f.status(), /Stopped/, 'native committed receipt must permit the following placement write');
  assert.equal(f.groups.length, 2); assert.equal(f.channels.length, 1);
  assert.equal(f.groups.find(group => group.name === 'Unlisted').description, 'Keep this');
  await sync('channels');
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(f.channels.length, 3);
  assert.ok(f.anonymous.has(f.channels.find(row => row.name === 'Anonymous').channel_id), 'anonymous channel must be activated');
  const chat = f.channels.find(channel => channel.name === 'Chat'), extra = f.settings.get(chat.channel_id);
  assert.equal(chat.channel_group_id, f.groups.find(group => group.name === 'General').channel_group_id);
  assert.equal(chat.description, 'Keep description'); assert.equal(chat.minimum_role, 'moderator'); assert.equal(chat.nsfw, true);
  assert.equal(extra.nsfw_message, 'Keep warning'); assert.equal(extra.icon, `attachment05_${id(12)}`); assert.equal(extra.mention_color, '#abcdef'); assert.equal(extra.calling_enabled, true);
  assert.equal(f.settings.get(f.channels.find(channel => channel.name === 'Announcements').channel_id).nsfw_message, '');
  const count = f.writes.length;
  await sync('categories'); await sync('channels'); await sync('roles');
  assert.equal(f.writes.length, count, 'unchanged sync must not write');
  const edited = sample(); edited.categores.General.Chat.description = 'New description'; edited.categores.General.Chat.nsfwMessage = 'New warning'; edited.categores.General.Chat.vc = false;
  await f.save(edited); await sync('channels');
  assert.equal(chat.description, 'New description'); assert.equal(extra.nsfw_message, 'New warning'); assert.equal(extra.calling_enabled, false);
});

test('role sync reloads JSON, preserves omitted fields, uses current revisions and keeps unlisted roles', async t => {
  const f = await communityFixture({roles: [{name: 'Players', permissions: ['viewChannels', 'sendMessages', 'useBotCommands'], color: '#AABBCC'}, {name: 'Helpers'}]}); t.after(f.close);
  await f.module.sync(f.context({section: 'roles'}));
  assert.doesNotMatch(f.status(), /Stopped/); assert.equal(f.roles.length, 3);
  assert.equal(f.roles[1].permissions, '2199023255555'); assert.equal(f.roles[2].permissions, '0');
  assert.notEqual(f.roles[1].position, f.roles[2].position);
  const revision = f.roles[1].revision;
  await f.save({roles: [{name: 'Players', color: '', description: '', mentionable: true}]});
  await f.module.sync(f.context({section: 'roles'}));
  assert.equal(f.roles[1].permissions, '2199023255555'); assert.equal(f.roles[1].color, '#aabbcc'); assert.equal(f.roles[1].mentionable, true); assert.equal(f.roles[1].revision, String(BigInt(revision) + 1n));
  assert.equal(f.roles.length, 3);
  await f.save({roles: [{name: 'Players', permissions: []}]});
  await f.module.sync(f.context({section: 'roles'}));
  assert.equal(f.roles[1].permissions, '0');
  const count = f.writes.length;
  await f.module.sync(f.context({section: 'roles'}));
  assert.equal(f.writes.length, count, 'unchanged permission names must not trigger writes');
  await f.save({roles: [{name: 'Players', permissions: ['sendMesages']}]});
  await f.module.sync(f.context({section: 'roles'}));
  assert.match(f.status(), /Unknown permission/);
  assert.equal(f.writes.length, count, 'unknown permissions must stop before writing');
});

test('role sync inserts thirty vanity roles below a bot with no numeric gap through the HTTP client', async t => {
  const setup = {roles: Array.from({length: 30}, (_, index) => ({name: `Vanity ${index + 1}`, permissions: []}))};
  const f = await communityFixture(setup); t.after(f.close);
  const bot = f.roles[0]; bot.position = 1; bot.permissions = '524288';
  const everyone = {...bot, id: id(16), kind: 'everyone', name: 'everyone', position: 0, permissions: '1'};
  const owner = {...bot, id: id(17), kind: 'owner', name: 'owner', position: 4294967295};
  f.roles.unshift(everyone); f.roles.push(owner);
  const protectedBefore = structuredClone([everyone, owner]);
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.url, `/v1/communities/${id(1)}/native/admin`);
      assert.equal(req.headers.authorization, `Bearer ${id(2)}`);
      let raw = ''; for await (const chunk of req) raw += chunk;
      res.end(JSON.stringify(await f.permission.admin(JSON.parse(raw))));
    } catch (error) {res.writeHead(400).end(JSON.stringify({error: error.message}));}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  const client = createClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`, token: id(2), author_id: id(3), channel_id: id(11), community_access: true});
  const sync = () => new CommunitySync(client, parseSetup(setup), f.file, Date.now() + 60000, new URL('./uploads/', f.file));
  const first = sync(); await first.run('roles');
  assert.equal(first.created, 30); assert.equal(f.roles.length, 33);
  assert.deepEqual([everyone, owner], protectedBefore);
  assert.equal(bot.permissions, '524288'); assert.equal(bot.position, 31);
  const vanity = f.roles.filter(role => role.kind === 'custom');
  assert.equal(new Set(f.roles.map(role => role.position)).size, 33);
  assert.ok(vanity.every(role => role.permissions === '0' && role.position > everyone.position && role.position < bot.position));
  assert.deepEqual(vanity.slice().sort((a, b) => b.position - a.position).map(role => role.name), setup.roles.map(role => role.name));
  const writes = f.writes.length;
  const second = sync(); await second.run('roles');
  assert.equal(second.unchanged, 30); assert.equal(f.writes.length, writes);
  setup.roles[0].mentionable = true;
  const revision = vanity[0].revision, position = vanity[0].position;
  const third = sync(); await third.run('roles');
  assert.equal(third.updated, 1); assert.equal(third.unchanged, 29);
  assert.equal(vanity[0].position, position);
  assert.equal(vanity[0].revision, String(BigInt(revision) + 1n));
});

test('invalid config and denied writes report errors; a later sync resumes from committed state', async t => {
  const f = await communityFixture(); t.after(f.close);
  await f.module.sync(f.context({section: 'categories'}));
  f.deny('save'); await f.module.sync(f.context({section: 'channels'}));
  assert.match(f.status(), /Stopped/); assert.match(f.status(), /Permission denied/);
  f.deny(null); await f.module.sync(f.context({section: 'channels'}));
  assert.doesNotMatch(f.status(), /Stopped/); assert.equal(f.channels.length, 3);
  const count = f.writes.length;
  await f.save({categores: {General: {Chat: {nsfw: 'false'}}}});
  await f.module.sync(f.context({section: 'channels'})); assert.equal(f.writes.length, count); assert.match(f.status(), /must be true or false/);
  await writeFile(f.file, '{');
  await f.open(); assert.match(f.status(), /Check setup.json/);
});

test('static channel icons upload once with no still companion; blank paths retain icons', async t => {
  const f = await communityFixture({categores: {Uncategorized: {Chat: {imageURL: 'icon.png'}}}}); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZsAAAAASUVORK5CYII=', 'base64'));
  await f.module.sync(f.context({section: 'channels'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  const icon = f.settings.get(f.channels[0].channel_id).icon;
  assert.equal(f.settings.get(f.channels[0].channel_id).icon_still, null);
  assert.equal(f.writes.filter(write => write.kind === 'upload').length, 1);
  const count = f.writes.length;
  await f.module.sync(f.context({section: 'channels'})); assert.equal(f.writes.length, count);
  await f.save({categores: {Uncategorized: {Chat: {imageURL: ''}}}}); await f.module.sync(f.context({section: 'channels'}));
  assert.equal(f.settings.get(f.channels[0].channel_id).icon, icon);
});

test('animated channel icons use the production HTTP route, save the returned still, and converge', async t => {
  const setup = {categories: {Uncategorized: {Chat: {imageURL: 'animated.gif'}}}};
  const f = await communityFixture(setup); t.after(f.close);
  const bytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAAKAAAAIf8LTkVUU0NBUEUyLjADAQAAACwAAAAAAQABAAACAkQBACH5BAAKAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
  await writeFile(new URL('animated.gif', f.file), bytes);
  const uploads = [];
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw), route = req.url.split('/native/')[1];
      if (route === 'channel-icon-images') {
        assert.equal(req.headers.authorization, `Bearer ${id(2)}`);
        assert.equal(body.channel_id, id(11));
        assert.deepEqual(Buffer.from(body.content_base64, 'base64'), bytes);
        uploads.push(body);
        await f.channel.settings({...body.settings, icon: `attachment05_${body.operation_id}`, icon_still: `attachment05_${id(90)}`});
        res.end(JSON.stringify({attachment_id: body.operation_id, media_type: 'image/apng', still: {attachment_id: id(90), media_type: 'image/webp'}, settings_saved: true}));
      } else {
        const routes = {'bot-commands': [f.client.command.request, body], 'community-structure': [f.community.structure, Array.isArray(body) ? body.map(row => row.command) : body], query: [f.community.query, body.query], command: [f.community.command, body.command], 'channel-settings': [f.channel.settings, body]};
        assert.ok(routes[route], `Unexpected native route: ${route}`);
        if (route === 'channel-settings') assert.notEqual(body.kind, 'save', 'icon settings are committed by the upload');
        const [method, arg] = routes[route];
        res.end(JSON.stringify(await method(arg)));
      }
    } catch (error) {res.writeHead(400).end(JSON.stringify({error: error.message}));}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  const client = createClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`, token: id(2), author_id: id(3), channel_id: id(11), community_access: true});
  const sync = () => f.module.sync({...f.context({section: 'channels'}), client});
  await sync();
  assert.doesNotMatch(nodes(f.tree()).map(node => node.text).join(' '), /Stopped|image paths skipped|items blocked/);
  assert.equal(uploads.length, 1);
  const settings = f.settings.get(f.channels[0].channel_id);
  assert.equal(settings.icon, `attachment05_${uploads[0].operation_id}`);
  assert.equal(settings.icon_still, `attachment05_${id(90)}`);
  assert.equal(settings.mention_color, '#abcdef');
  const baseline = await new CommunitySync(client, parseSetup(setup), f.file, Date.now() + 60000).assess();
  assert.equal(baseline.channels.percent, 100);
  assert.equal(baseline.channels.blocked, 0);
  const count = f.writes.length;
  // Format detection belongs to the host, not a filename-extension allowlist.
  await writeFile(new URL('icon.apng', f.file), bytes);
  await f.save({categories: {Uncategorized: {Chat: {imageURL: 'icon.apng'}}}});
  await sync();
  assert.doesNotMatch(nodes(f.tree()).map(node => node.text).join(' '), /Stopped|image paths skipped|items blocked/);
  assert.equal(uploads.length, 1);
  assert.equal(f.writes.length, count);
});

test('a failed settings save retries the same channel icon upload and preserves its companion', async t => {
  const f = await communityFixture({categories: {Uncategorized: {Chat: {imageURL: 'icon.gif'}}}}); t.after(f.close);
  await writeFile(new URL('icon.gif', f.file), Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'));
  const uploads = [];
  f.asset.channelIconImages = async body => {
    uploads.push(body);
    await f.channel.settings({...body.settings, icon: `attachment05_${body.operation_id}`, icon_still: `attachment05_${id(91)}`});
    return {attachment_id: body.operation_id, still: {attachment_id: id(91)}, settings_saved: true};
  };
  f.deny('save');
  await f.module.sync(f.context({section: 'channels'}));
  assert.match(f.status(), /Stopped/);
  assert.equal(uploads.length, 1);
  assert.equal(f.settings.get(f.channels[0].channel_id).icon, `attachment05_${id(12)}`);
  f.deny(null);
  await f.module.sync(f.context({section: 'channels'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  for (const key of ['operation_id', 'channel_id', 'content_base64']) assert.equal(uploads[1][key], uploads[0][key]);
  assert.equal(f.settings.get(f.channels[0].channel_id).icon_still, `attachment05_${id(91)}`);
});

test('rejected channel images leave the existing icon unchanged and report a failed sync', async t => {
  const f = await communityFixture({categories: {Uncategorized: {Chat: {imageURL: 'unsupported.webp'}}}}); t.after(f.close);
  await writeFile(new URL('unsupported.webp', f.file), 'unsupported image bytes');
  f.asset.channelIconImages = async () => {throw Object.assign(new Error('Unsupported channel image'), {status: 400});};
  await f.module.sync(f.context({section: 'channels'}));
  assert.match(f.status(), /Stopped/);
  assert.match(f.status(), /Unsupported channel image/);
  assert.match(f.status(), /Chat/);
  assert.match(f.status(), /unsupported\.webp/);
  assert.equal(f.settings.get(f.channels[0].channel_id).icon, `attachment05_${id(12)}`);
  assert.equal(f.writes.some(write => write.kind === 'save'), false);
});

test('schema validates incomplete files and rejects unknown fields instead of silently ignoring them', () => {
  assert.deepEqual(parseSetup({}), {categories: [], roles: [], emojis: []});
  assert.equal(parseSetup({categories: {General: {Chat: {}}}}).categories.length, 1);
  for (const permissions of [1, '1', '', [1], ['sendMesages']]) {
    assert.throws(() => parseSetup({roles: [{name: 'Bad', permissions}]}), /array of names|Unknown permission/);
  }
  assert.throws(() => parseSetup({categories: {General: {Chat: {vcc: true}}}}), /Unsupported field/);
  assert.throws(() => parseSetup({categories: {General: {Chat: {}}, Games: {Chat: {}}}}), /Duplicate channel/);
});

test('rules and terms paragraphs are joined and validated', () => {
  const rulesAndTerms = ['Be respectful.\nRespect privacy.', 'Do not spam.'];
  assert.equal(parseSetup({rulesAndTerms}).rulesAndTerms, 'Be respectful.\nRespect privacy.\n\nDo not spam.');
  assert.equal(parseSetup({rulesAndTerms: []}).rulesAndTerms, '');
  for (const invalid of [null, '', 1, false, {rules: '', terms: ''}, ['Valid', 1], [{description: 'Text'}]]) {
    assert.throws(() => parseSetup({rulesAndTerms: invalid}), /rulesAndTerms/);
  }
});

test('expired batches, protected roles and concurrent syncs do not perform extra writes', async t => {
  const f = await communityFixture(); t.after(f.close);
  await f.module.sync({...f.context({section: 'categories'}), expiresAt: Date.now()});
  assert.match(f.status(), /Time limit reached/); assert.equal(f.writes.length, 0);
  const pending = f.module.sync(f.context({section: 'categories'}));
  await f.module.sync(f.context({section: 'categories'}));
  assert.match(f.status(), /already running/); await pending;
  assert.equal(f.groups.filter(group => group.name === 'General').length, 1);
  const count = f.writes.length;
  await f.save({roles: [{name: 'Bot', permissions: ['viewChannels']}]});
  await f.module.sync(f.context({section: 'roles'}));
  assert.match(f.status(), /protected role/); assert.equal(f.writes.length, count);
});

test('baseline reports 85% from 17 of 20 full matches, ignores extra items, and never writes', async t => {
  const baseline = {categories: {Uncategorized: Object.fromEntries(Array.from({length: 20}, (_, i) => [`C${i}`, {description: '', nsfwMessage: ''}]))}};
  const f = await communityFixture(baseline); t.after(f.close);
  for (let i = 0; i < 17; i++) {
    const channel_id = `channel05_${id(100 + i)}`;
    f.channels.push({...f.channels[0], channel_id, name: `C${i}`, position: String(i)});
    f.settings.set(channel_id, {...f.settings.get(f.channels[0].channel_id), channel_id});
  }
  const comparison = await new CommunitySync(f.client, parseSetup(baseline), f.file, Date.now() + 60000).assess();
  assert.equal(comparison.channels.percent, 85);
  assert.equal(comparison.channels.matched, 17); assert.equal(comparison.channels.total, 20);
  assert.equal(comparison.roles.percent, null); assert.equal(f.writes.length, 0);
  await f.open();
  assert.equal(nodes(f.tree()).find(node => node.attributes?.['aria-label'] === 'Channels baseline match').attributes['aria-valuenow'], '85');
});

test('anonymous channels contribute to the baseline and read failures show unknown', async t => {
  const f = await communityFixture(); t.after(f.close);
  await f.module.sync(f.context({section: 'categories'}));
  await f.module.sync(f.context({section: 'channels'}));
  const inspect = () => new CommunitySync(f.client, parseSetup(sample()), f.file, Date.now() + 60000).assess();
  const before = await inspect();
  assert.equal(before.categories.percent, 100); assert.equal(before.channels.percent, 100); assert.equal(before.channels.blocked, 0);
  assert.doesNotMatch(f.status(), /anonymous channels skipped|unavailable through the bot API/);
  f.channel.settings = async () => {throw new Error('offline');};
  const after = await inspect(); assert.equal(after.channels.percent, null); assert.equal(after.channels.error, 'offline');
});

test('reset preview and cancel are read-only; confirmation removes structure, keeps source channel and allows rebuilding', async t => {
  const f = await communityFixture(); t.after(f.close);
  await f.module.sync(f.context({section: 'categories'})); await f.module.sync(f.context({section: 'channels'}));
  const oldGroups = f.groups.map(row => row.channel_group_id), oldDeleted = f.channels.find(row => row.name === 'Announcements').channel_id;
  const originalRoles = structuredClone(f.roles), count = f.writes.length;
  await f.module.sync(f.context({section: 'review-reset'}));
  const cancelled = resetArgs(f);
  assert.equal(f.writes.length, count); assert.match(f.status(), /Delete 2 channels and 2 categories/);
  await f.module.sync(f.context({section: 'cancel-reset'}));
  await f.module.sync(f.context({...cancelled, confirmation: 'RESET'}));
  assert.match(f.status(), /confirmation expired/); assert.equal(f.writes.length, count);
  await f.module.sync(f.context({section: 'review-reset'}));
  const args = resetArgs(f);
  await f.module.sync(f.context({...args, confirmation: 'RESET'}));
  assert.match(f.status(), /Reset verified/); assert.equal(f.groups.length, 0); assert.equal(f.channels.length, 1);
  assert.equal(f.channels[0].channel_id, `channel05_${id(11)}`); assert.equal(f.channels[0].name, 'general'); assert.equal(f.channels[0].channel_group_id, null);
  assert.equal(f.channels[0].nsfw, false); assert.equal(f.channels[0].description, '');
  assert.deepEqual(f.roles, originalRoles);
  const after = f.writes.length;
  await f.module.sync(f.context({...args, confirmation: 'RESET'})); assert.equal(f.writes.length, after, 'confirmation is single-use');
  await f.module.sync(f.context({section: 'categories'})); await f.module.sync(f.context({section: 'channels'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.ok(f.groups.every(row => !oldGroups.includes(row.channel_group_id)));
  assert.notEqual(f.channels.find(row => row.name === 'Announcements').channel_id, oldDeleted);
});

test('reset preserves an already-default general channel when channel settings writes are denied', async t => {
  const f = await communityFixture(); t.after(f.close);
  Object.assign(f.channels[0], {name: 'general', description: '', nsfw: false, minimum_role: 'member', position: '0'});
  Object.assign(f.settings.get(f.channels[0].channel_id), {icon: null, icon_still: null, calling_enabled: true, nsfw_message: '', mention_color: null});
  f.deny('save');
  await f.module.sync(f.context({section: 'review-reset'}));
  await f.module.sync(f.context({...resetArgs(f), confirmation: 'RESET'}));
  assert.match(f.status(), /Reset verified/);
  assert.equal(f.groups.length, 0);
  assert.equal(f.channels[0].revision, '1', 'an unchanged keeper needs no write');
});

test('reset rejects missing confirmation, another actor/card, and a changed community before any write', async t => {
  const f = await communityFixture(); t.after(f.close);
  await f.module.sync(f.context({section: 'review-reset'}));
  let args = resetArgs(f);
  await f.module.sync(f.context(args)); assert.match(f.status(), /Type RESET/); assert.equal(f.writes.length, 0);
  await f.module.sync(f.context({section: 'review-reset'})); args = resetArgs(f);
  await f.module.sync({...f.context({...args, confirmation: 'RESET'}), userId: id(99)});
  assert.equal(f.writes.length, 0);
  await f.module.sync({...f.context({...args, confirmation: 'RESET'}), source: {post_id: id(99)}});
  assert.equal(f.writes.length, 0);
  f.groups[0].revision = '2';
  await f.module.sync(f.context({...args, confirmation: 'RESET'}));
  assert.match(f.status(), /changed since the reset preview/); assert.equal(f.writes.length, 0);
});

test('a failed reset reports partial deletion and requires a new review; internal channels stay', async t => {
  const f = await communityFixture(); t.after(f.close);
  await f.module.sync(f.context({section: 'categories'})); await f.module.sync(f.context({section: 'channels'}));
  f.channels.push({...f.channels[0], channel_id: `channel05_${id(99)}`, internal: true, name: 'internal'});
  await f.module.sync(f.context({section: 'review-reset'})); const args = resetArgs(f);
  f.deny('delete_channel_group'); await f.module.sync(f.context({...args, confirmation: 'RESET'}));
  assert.match(f.status(), /Stopped/);
  assert.match(f.status(), /Permission denied deleting category “Unlisted”/);
  assert.match(f.status(), /Manage channels and Manage channel overrides/);
  assert.equal(f.channels.length, 2); assert.equal(f.groups.length, 2);
  const count = f.writes.length;
  await f.module.sync(f.context({...args, confirmation: 'RESET'})); assert.equal(f.writes.length, count);
  f.deny(null); await f.module.sync(f.context({section: 'review-reset'}));
  await f.module.sync(f.context({...resetArgs(f), confirmation: 'RESET'}));
  assert.match(f.status(), /Reset verified/); assert.equal(f.channels.filter(row => !row.internal).length, 1); assert.equal(f.groups.length, 0);
});


test('unchanged channel sync reads settings in bounded batches and rejects incomplete results', async () => {
  const channels = Array.from({length: 51}, (_, position) => ({
    channel_id: `channel05_${id(position + 100)}`, channel_group_id: null,
    name: `Channel ${position}`, position: String(position), revision: '1',
    description: '', nsfw: false, minimum_role: 'member', internal: false,
  }));
  const setup = {categories: [{name: 'Uncategorized', channels: channels.map(row => ({name: row.name, settings: {}}))}], roles: [], emojis: []};
  const batches = []; let incomplete = false;
  const api = {community: {
      query: async ({kind}) => ({kind, args: {value: {rows: kind === 'channels' ? channels : [], next_cursor: null}}}),
      command: async () => assert.fail('an unchanged sync must not write')
    },
    channel: {
      settings: async request => {
        assert.equal(request.kind, 'read', 'an unchanged sync must not write');
        batches.push(request.channel_ids.length);
        const ids = incomplete ? request.channel_ids.slice(1) : request.channel_ids;
        return {kind: 'settings', rows: ids.map(channel_id => ({channel_id, icon: null, icon_still: null, calling_enabled: true, nsfw_message: '', mention_color: null}))};
      }
    }};
  const make = () => new CommunitySync(api, setup, new URL('file:///setup.json'), Date.now() + 60000, new URL('file:///uploads/'));
  const sync = make(); await sync.run('channels');
  assert.equal(sync.unchanged, 51);
  assert.deepEqual(batches, [50, 1]);
  incomplete = true;
  await assert.rejects(() => make().run('channels'), /Channel settings unavailable/);
});


test('new categories use observed native positions rather than assuming visible append order', async t => {
  const f = await communityFixture({categores: {New: {}}, roles: []}); t.after(f.close);
  const command = f.community.command;
  f.community.command = async request => {
    const reply = await command(request);
    if (request.kind === 'create_channel_group') f.groups.find(row => row.name === 'New').position = '7';
    return reply;
  };
  await f.module.sync(f.context({section: 'categories'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(f.groups.find(row => row.name === 'New').position, '0');
  assert.equal(f.writes.filter(row => row.kind === 'set_channel_group_position').length, 1);
});


test('channel icon uploads run sequentially and retain native request spacing', async t => {
  const setup = {categories: {Uncategorized: Object.fromEntries(Array.from({length: 9}, (_, i) => [`Image ${i}`, {imageURL: 'icon.png'}]))}};
  const f = await communityFixture(setup); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('bounded upload fixture'));
  let active = 0, peak = 0;
  const started = [];
  const upload = f.asset.channelIconImages;
  f.asset.channelIconImages = async request => {
    started.push(Date.now()); peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 50));
    active--;
    return upload(request);
  };
  const sync = new CommunitySync({...f.client,
communityId: id(1)}, parseSetup(setup), f.file, Date.now() + 60000);
  await sync.run('channels');
  assert.equal(started.length, 9);
  assert.equal(peak, 1);
  assert.equal(active, 0);
  for (let i = 0; i < started.length; i++) for (let j = i + 4; j < started.length; j++)
    assert.ok(started[j] - started[i] >= (j - i - 3) * 120 - 30, 'uploads must respect the bounded request burst');
  assert.equal(f.channels.filter(row => row.name.startsWith('Image ') && f.settings.get(row.channel_id)?.icon).length, 9);
});

test('a failed upload stops before starting any later images', async t => {
  const setup = {categories: {Uncategorized: Object.fromEntries(Array.from({length: 20}, (_, i) => [`Image ${i}`, {imageURL: 'icon.png'}]))}};
  const f = await communityFixture(setup); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('bounded upload fixture'));
  let started = 0, active = 0, drained = false;
  f.asset.channelIconImages = async request => {
    const index = started++; active++;
    try {
      await new Promise(resolve => setTimeout(resolve, index ? 500 : 280));
      if (!index) throw new Error('image upload rejected');
      drained = true;
      return {attachment_id: request.operation_id, still: null};
    } finally {active--;}
  };
  const sync = new CommunitySync({...f.client,
communityId: id(1)}, parseSetup(setup), f.file, Date.now() + 60000);
  await assert.rejects(() => sync.run('channels'), /image upload rejected/);
  assert.equal(started, 1);
  assert.equal(active, 0);
  assert.equal(drained, false);
});

test('full sync serializes emoji and icon uploads, then converges without uploading again', async t => {
  const setup = {categories: {General: {One: {imageURL: 'icon.png'}, Two: {imageURL: 'icon.png'}}},
    emojis: [{name: 'spark', imageURL: 'icon.png'}, {name: 'wave', imageURL: 'icon.png'}]};
  const f = await communityFixture(setup); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('mixed upload fixture'));
  const active = {icon: 0, emoji: 0}; let overlap = false, peak = 0, uploads = 0;
  for (const [method, kind] of [['channelIconImages', 'icon'], ['communityEmojis', 'emoji']]) {
    const original = f.asset[method];
    f.asset[method] = async request => {
      active[kind]++; uploads++;
      overlap ||= active.icon > 0 && active.emoji > 0;
      peak = Math.max(peak, active.icon + active.emoji);
      try {
        await new Promise(resolve => setTimeout(resolve, 100));
        return await original(request);
      } finally {active[kind]--;}
    };
  }
  await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(overlap, false);
  assert.equal(peak, 1);
  assert.deepEqual(active, {icon: 0, emoji: 0});
  assert.equal(uploads, 4);
  await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(uploads, 4);
});


test('larger emoji and icon syncs keep only one upload active', async t => {
  const setup = {categories: {General: Object.fromEntries(Array.from({length: 10}, (_, i) => [`Image ${i}`, {imageURL: 'icon.png'}]))},
    emojis: Array.from({length: 10}, (_, i) => ({name: `emoji_${i}`, imageURL: 'icon.png'}))};
  const f = await communityFixture(setup); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('shared upload fixture'));
  let active = 0, peak = 0, uploads = 0;
  for (const method of ['channelIconImages', 'communityEmojis']) {
    const original = f.asset[method];
    f.asset[method] = async request => {
      uploads++; peak = Math.max(peak, ++active);
      try {await new Promise(resolve => setTimeout(resolve, 30)); return await original(request);}
      finally {active--;}
    };
  }
  await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(uploads, 20);
  assert.equal(active, 0);
  assert.equal(peak, 1);
});


test('new channel settings use confirmed defaults while existing settings are preserved', async t => {
  const setup = {categories: {Uncategorized: {Chat: {}, New: {vc: false}}}};
  const f = await communityFixture(setup); t.after(f.close);
  const existing = f.channels.find(row => row.name === 'Chat');
  f.settings.get(existing.channel_id).mention_color = '#123456';
  const unrelated = {...existing, channel_id: `channel05_${id(77)}`, name: 'Outside setup'};
  f.channels.push(unrelated); f.settings.set(unrelated.channel_id, {...f.settings.get(existing.channel_id), channel_id: unrelated.channel_id});
  const reads = [], read = f.channel.settings;
  f.channel.settings = async request => {
    if (request.kind === 'read') reads.push(...request.channel_ids);
    return read(request);
  };
  const sync = new CommunitySync({...f.client,
communityId: id(1)}, parseSetup(setup), f.file, Date.now() + 60000);
  await sync.run('channels');
  assert.deepEqual(reads, [existing.channel_id]);
  assert.equal(f.settings.get(existing.channel_id).mention_color, '#123456');
  const created = f.channels.find(row => row.name === 'New');
  assert.equal(f.settings.get(created.channel_id).calling_enabled, false);
  assert.equal(f.writes.find(row => row.kind === 'save').expected_revision, '2');
});


test('denied anonymous activation stays incomplete and a later sync enables the same channel once', async t => {
  const f = await communityFixture(); t.after(f.close);
  f.deny('enable_anonymous');
  await f.module.sync(f.context({section: 'all'}));
  assert.match(f.status(), /Stopped/);
  const channel = f.channels.find(row => row.name === 'Anonymous');
  assert.ok(channel); assert.equal(f.anonymous.has(channel.channel_id), false);
  const inspect = () => new CommunitySync(f.client, parseSetup(sample()), f.file, Date.now() + 60000).assess();
  assert.notEqual((await inspect()).channels.percent, 100);
  f.deny(null); await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/); assert.ok(f.anonymous.has(channel.channel_id));
  assert.equal((await inspect()).channels.percent, 100);
  const count = f.writes.length;
  await f.module.sync(f.context({section: 'all'}));
  assert.equal(f.writes.length, count);
  assert.equal(f.channels.filter(row => row.name === 'Anonymous').length, 1);
});


test('anonymous activation finishes before the next channel icon starts', async t => {
  const setup = {categories: {Uncategorized: {Anonymous: {anon: true}, Public: {imageURL: 'icon.png'}}}};
  const f = await communityFixture(setup); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('sequential upload fixture'));
  const events = [];
  const activate = f.channel.anonymousChannels, upload = f.asset.channelIconImages;
  f.channel.anonymousChannels = async request => {
    if (request.kind !== 'enable') return activate(request);
    events.push('activation started');
    await new Promise(resolve => setTimeout(resolve, 50));
    const result = await activate(request);
    events.push('activation finished');
    return result;
  };
  f.asset.channelIconImages = async request => {events.push('icon started'); return upload(request);};
  const sync = new CommunitySync(f.client, parseSetup(setup), f.file, Date.now() + 60000);
  await sync.run('channels');
  assert.deepEqual(events, ['activation started', 'activation finished', 'icon started']);
  assert.ok(f.anonymous.has(f.channels.find(row => row.name === 'Anonymous').channel_id));
});
