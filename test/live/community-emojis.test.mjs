import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {permissionMask} from '@pulchra/standard-library/commands';
import {CommunitySync} from '../../.build/modules/community-builder/sync.js';
import {parseSetup} from '../../.build/modules/community-builder/config.js';
import {createFixture} from './fixture.mjs';

test('configured emojis upload and assess through the native host', {
  timeout: 300000, skip: !process.env.PULCHRA_TEST_IMAGE_SETUP,
}, async t => {
  const file = pathToFileURL(path.resolve(process.env.PULCHRA_TEST_IMAGE_SETUP));
  const configured = parseSetup(JSON.parse(await readFile(file, 'utf8')));
  const {bot} = await createFixture(t, {grantUserRole: false,
    onNativeLog: (name, message) => {if (/error/i.test(message)) t.diagnostic(`[${name}] ${message}`);},
    botPermissions: permissionMask(['viewChannels', 'sendMessages', 'shareMedia', 'viewRoles'])});
  const setup = {categories: [], roles: [], emojis: configured.emojis.filter(spec =>
    !process.env.PULCHRA_TEST_EMOJI_NAME || spec.name === process.env.PULCHRA_TEST_EMOJI_NAME)};
  const upload = bot.client.asset.communityEmojis;
  let completed = 0;
  bot.client.asset.communityEmojis = async (body, options) => {
    try {
      const receipt = await upload(body, options);
      t.diagnostic(`Confirmed emoji ${++completed}/${setup.emojis.length}: ${body.name}`);
      return receipt;
    } catch (error) {throw new Error(`Emoji upload failed: ${body.name}`, {cause: error});}
  };
  await new CommunitySync(bot.client, setup, file, Date.now() + 240000, new URL('./uploads/', file)).run('emojis');
  const status = await new CommunitySync(bot.client, setup, file, Date.now() + 60000, new URL('./uploads/', file)).assess();
  assert.equal(completed, setup.emojis.length);
  assert.equal(status.emojis.percent, 100);
});
