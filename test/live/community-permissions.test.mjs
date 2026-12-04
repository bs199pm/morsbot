import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {permissionMask} from '@pulchra/standard-library/commands';
import {CommunityBuilderModule} from '../../.build/modules/community-builder.js';
import {CommunitySync} from '../../.build/modules/community-builder/sync.js';
import {parseSetup} from '../../.build/modules/community-builder/config.js';
import {createFixture} from './fixture.mjs';

test('native /community permissions deny everyone without locking out the bot', {timeout: 240000}, async t => {
  const {bot, channelId} = await createFixture(t, {grantUserRole: false,
    botPermissions: permissionMask(['viewChannels', 'sendMessages', 'shareMedia', 'viewRoles', 'viewMembers', 'manageChannels', 'manageChannelOverrides', 'manageRoles'])});
  const directory = await mkdtemp(path.join(tmpdir(), 'morsbot-permission-acceptance-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const file = pathToFileURL(path.join(directory, 'setup.json'));
  await writeFile(file, JSON.stringify({roles: [{name: 'Readers', permissions: ['viewChannels']}],
    categories: {Private: {permissions: [{role: 'everyone', deny: ['viewChannels']},
      {role: 'Readers', allow: ['viewChannels']}], channels: {'Private chat': {}}}}}));
  const module = new CommunityBuilderModule(file, new URL('./uploads/', file));
  let card;
  // This test exercises permission writes directly; the separate progress acceptance
  // covers real signed interactions and the private card's live state.
  const sync = async section => {
    await new CommunitySync(bot.client, parseSetup(JSON.parse(await readFile(file, 'utf8'))), file,
      Date.now() + 60000, new URL('./uploads/', file)).run(section);
    card = await module.card(bot.client);
  };
  for (const section of ['categories', 'channels', 'roles', 'permissions']) {
    await sync(section);
    assert.doesNotMatch(card, /Stopped/, `${section}: ${card}`);
  }
  const groups = await bot.client.community.query({kind: 'channel_groups', args: {page: {cursor: null, limit: 100}}});
  const group = groups.args.value.rows.find(row => row.name === 'Private');
  assert.ok(group);
  const scope = {kind: 'category', id: group.channel_group_id.slice('channel_group05_'.length)};
  const read = target => bot.client.permission.admin({kind: 'read_overwrites', scope, target, cursor: null, limit: 100});
  const own = await read({kind: 'member', id: bot.client.authorId});
  assert.equal(own.rows[0].value.allow, '1');
  const roles = await bot.client.permission.admin({kind: 'list_roles'});
  const everyone = roles.rows.find(row => row.name === 'everyone');
  assert.equal((await read({kind: 'role', id: everyone.id, revision: everyone.revision})).rows[0].value.deny, '1');
  const before = own.policy_revision;
  await sync('permissions');
  assert.doesNotMatch(card, /Stopped/);
  assert.equal((await read({kind: 'member', id: bot.client.authorId})).policy_revision, before);
  // Verify the resulting channel remains usable, beyond the category inspection.
  const channels = await bot.client.community.query({kind: 'channels', args: {page: {cursor: null, limit: 100}}});
  const channel = channels.args.value.rows.find(row => row.name === 'Private chat');
  assert.ok(channel);
  assert.equal(await bot.client.permission.can('send', {channelId: channel.channel_id.slice('channel05_'.length)}), true);
});
