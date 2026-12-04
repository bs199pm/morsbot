import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {newOperationId} from '@pulchra/standard-library';
import {permissionMask} from '@pulchra/standard-library/commands';
import {CommunitySync} from '../../.build/modules/community-builder/sync.js';
import {createFixture} from './fixture.mjs';

test('syncing thirteen empty categories reaches an online regular member', {timeout: 180000}, async t => {
  const errors = [];
  const {owner, bot, user} = await createFixture(t, {
    includeUser: true,
    grantUserRole: false,
    botPermissions: permissionMask(['viewChannels', 'sendMessages', 'shareMedia', 'viewRoles', 'manageChannels']),
    onNativeLog(name, message, options) {
      if (/ResourceLimit/.test(JSON.stringify([message, options]))) errors.push({name, message, options});
    },
  });
  t.diagnostic('Peers ready; startup errors: ' + JSON.stringify(errors));
  errors.length = 0;
  const setup = {
    categories: Array.from({length: 13}, (_, i) => ({name: `Category ${i + 1}`, channels: []})),
    roles: [], emojis: [],
  };
  const file = pathToFileURL(path.resolve('modules/community-builder/setup.example.json'));
  const sync = new CommunitySync(bot.client, setup, file, Date.now() + 90000, new URL('./uploads/', file));
  await sync.assess();
  let incremental = false;
  sync.onProgress = async (baseline, section) => {
    if (section !== 'categories' || baseline.categories.matched !== 1) return;
    for (const observer of [owner, user]) {
      const deadline = Date.now() + 30000;
      for (;;) {
        const groups = await groupsFor(observer);
        if (groups.some(row => row.name === setup.categories[0].name)) {
          assert.ok(!groups.some(row => row.name === setup.categories[1].name), 'The first category must be visible before the next starts');
          break;
        }
        assert.ok(Date.now() < deadline, 'The first category must reach each observer before sync continues');
        await delay(200);
      }
    }
    incremental = true;
  };
  await sync.run('categories');
  assert.equal(incremental, true);

  async function groupsFor(peer) {
    const response = await peer.client.community.query({kind: 'channel_groups', args: {page: {cursor: null, limit: 100}}});
    return response.args.value.rows;
  }
  for (const observer of [owner, user]) {
    const deadline = Date.now() + 30000;
    let groups;
    do {
      groups = await groupsFor(observer);
      if (setup.categories.every(spec => groups.some(group => group.name === spec.name))) break;
      await delay(200);
    } while (Date.now() < deadline);
    assert.ok(setup.categories.every(spec => groups.some(group => group.name === spec.name)),
      `Every online peer must see every synced category (observer=${observer === owner ? 'owner' : 'user'}, visible=${groups.length}, limits=${JSON.stringify(errors)})`);
  }

  const removed = (await groupsFor(owner)).find(row => row.name === setup.categories[0].name);
  await owner.client.community.command({kind: 'delete_channel_group', args: {
    operation_id: 'op05_' + newOperationId(), channel_group_id: removed.channel_group_id,
    expected_revision: removed.revision, delete_child_channels: false,
  }});
  const deadline = Date.now() + 30000;
  for (;;) {
    if (!(await groupsFor(user)).some(row => row.channel_group_id === removed.channel_group_id)) break;
    assert.ok(Date.now() < deadline, 'Deletion of a visible empty category must reach the regular member');
    await delay(200);
  }
  await delay(2000);
  assert.deepEqual(errors, []);
});
