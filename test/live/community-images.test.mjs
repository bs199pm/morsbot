import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {permissionMask} from '@pulchra/standard-library/commands';
import {CommunitySync} from '../../.build/modules/community-builder/sync.js';
import {parseSetup} from '../../.build/modules/community-builder/config.js';
import {createFixture} from './fixture.mjs';

test('configured channel images sync through the native upload and settings route', {
  timeout: 300000, skip: !process.env.PULCHRA_TEST_IMAGE_SETUP,
}, async t => {
  const file = pathToFileURL(path.resolve(process.env.PULCHRA_TEST_IMAGE_SETUP));
  const configured = parseSetup(JSON.parse(await readFile(file, 'utf8')));
  const seen = new Set();
  const channels = configured.categories.flatMap(group => group.channels)
    .filter(channel => channel.settings.imageURL && !seen.has(channel.settings.imageURL) && seen.add(channel.settings.imageURL))
    .map(channel => ({name: channel.name, settings: {imageURL: channel.settings.imageURL, vc: false}}));
  assert.ok(channels.length);
  const {bot} = await createFixture(t, {grantUserRole: false,
    botPermissions: permissionMask(['viewChannels', 'sendMessages', 'shareMedia', 'viewRoles', 'manageChannels'])});
  const upload = bot.client.asset.channelIconImages;
  let completed = 0;
  bot.client.asset.channelIconImages = async body => {
    try {
      const result = await upload(body, {timeout: 90000});
      t.diagnostic(`Confirmed icon ${++completed}/${channels.length}: ${body.settings.name}`);
      return result;
    } catch (error) {
      throw new Error(`Icon upload failed for ${body.settings.name}`, {cause: error});
    }
  };
  const setup = {categories: [{name: 'Uncategorized', channels}], roles: [], emojis: []};
  const sync = new CommunitySync(bot.client, setup, file, Date.now() + 240000, new URL('./uploads/', file));
  await sync.run('channels');
  const assessment = await new CommunitySync(bot.client, setup, file, Date.now() + 60000, new URL('./uploads/', file)).assess();
  assert.equal(assessment.channels.percent, 100);
});
