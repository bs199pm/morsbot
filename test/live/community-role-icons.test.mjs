import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {permissionMask} from '@pulchra/standard-library/commands';
import {CommunitySync} from '../../.build/modules/community-builder/sync.js';
import {parseSetup} from '../../.build/modules/community-builder/config.js';
import {communityFixture} from '../helpers/community-fixture.mjs';
import {createFixture} from './fixture.mjs';

test('bot syncs role icons through the installed host, updates them and preserves unconfigured icons', {timeout: 150000}, async t => {
  const setup = {roles: [{name: 'Icon test role', imageURL: './role.gif'}]};
  const files = await communityFixture(setup);
  t.after(files.close);
  const bytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
  await writeFile(new URL('./role.gif', files.file), bytes);
  const {owner, bot} = await createFixture(t, {includeUser: false,
    botPermissions: permissionMask(['viewChannels', 'sendMessages', 'viewRoles', 'manageRoles'])});
  const sync = () => new CommunitySync(bot.client, parseSetup(setup), files.file, Date.now() + 60000, new URL('./uploads/', files.file));
  const getRole = async client => (await client.permission.admin({kind: 'list_roles'})).rows.find(row => row.name === 'Icon test role');
  await sync().run('roles');
  const created = await getRole(bot.client);
  assert.ok(created.icon_image);
  assert.equal(Object.hasOwn(created, 'icon_rgba'), false);
  assert.equal((await sync().assess()).roles.matched, 1);
  await sync().run('roles');
  assert.equal((await getRole(bot.client)).revision, created.revision, 'Unchanged icon does not rewrite the role');
  bytes.set([255, 0, 0, 255, 0, 0], 13);
  await writeFile(new URL('./role.gif', files.file), bytes);
  await sync().run('roles');
  const updated = await getRole(bot.client);
  assert.notEqual(updated.icon_image, created.icon_image);
  delete setup.roles[0].imageURL;
  setup.roles[0].description = 'Keep the icon';
  await sync().run('roles');
  assert.equal((await getRole(bot.client)).icon_image, updated.icon_image);
  const deadline = Date.now() + 30000;
  for (;;) {
    const remote = await getRole(owner.client);
    if (remote?.icon_image === updated.icon_image && remote.description === 'Keep the icon') break;
    assert.ok(Date.now() < deadline, 'Role icon and description must reach the owner');
    await delay(200);
  }
});
