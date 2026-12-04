import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {permissionMask} from '@pulchra/standard-library/commands';
import {CommunitySync} from '../../.build/modules/community-builder/sync.js';
import {parseSetup} from '../../.build/modules/community-builder/config.js';
import {createFixture} from './fixture.mjs';

test('configured role batch remains responsive and replicates to the owner', {timeout: 240000}, async t => {
  const file = new URL('../../modules/community-builder/setup.json', import.meta.url);
  const {roles} = JSON.parse(await readFile(file, 'utf8'));
  const setup = parseSetup({roles});
  const logs = [];
  t.after(async () => {
    await mkdir('.test-output', {recursive: true});
    await writeFile('.test-output/community-role-bulk.json', JSON.stringify(logs, null, 2));
  });
  const grants = [...new Set(['viewChannels', 'sendMessages', 'viewRoles', 'manageRoles', ...roles.flatMap(role => role.permissions ?? [])])];
  const {owner, bot} = await createFixture(t, {includeUser: process.env.PULCHRA_ROLE_THIRD_PEER === '1', botPermissions: permissionMask(grants),
    onNativeLog: (peer, message, options) => {
      if (['warn', 'error'].includes(options?.level)) logs.push({peer, message, fields: options.fields});
    }});
  logs.length = 0;
  const started = Date.now();
  const sync = new CommunitySync(bot.client, setup, file, Date.now() + 180000, new URL('../../.test-output/uploads/', import.meta.url));
  sync.onProgress = async baseline => console.log(`[bulk] ${baseline.roles.matched}/${roles.length} ${Date.now()-started}ms`);
  await sync.assess();
  await sync.run('roles');
  const deadline = Date.now() + 30000;
  for (;;) {
    const page = await owner.client.permission.admin({kind: 'list_roles'}, {timeout: 5000});
    if (roles.every(role => page.rows?.some(row => row.name === role.name))) break;
    assert.ok(Date.now() < deadline, 'All configured roles must reach the owner');
    await delay(200);
  }
  console.log(`[bulk] completed ${roles.length} roles in ${Date.now()-started}ms; warnings=${logs.length}`);
  assert.equal(logs.length, 0, 'Role synchronization warnings/errors: see .test-output/community-role-bulk.json');
});
