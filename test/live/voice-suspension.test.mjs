import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {permissionMask} from '@pulchra/standard-library/commands';
import {CommunitySync} from '../../.build/modules/community-builder/sync.js';
import {createFixture} from './fixture.mjs';

test('denied voice feed stays quiet during channel sync and resumes when calling returns', {timeout: 180000}, async t => {
  const errors = [];
  const {owner, bot, channelId} = await createFixture(t, {grantUserRole: false,
    botPermissions: permissionMask(['viewChannels', 'sendMessages', 'joinCalls']),
    onNativeLog: (name, message) => {if (name === 'bot' && /observations\.rs:.*Unauthorized/.test(message)) errors.push(message);},
  });
  const file = new URL('./voice-suspension.test.mjs', import.meta.url);
  const rows = await owner.client.community.query({kind: 'channels', args: {page: {cursor: null, limit: 100}}});
  const channel = rows.args.value.rows.find(row => row.channel_id === `channel05_${channelId}` || row.channel_id === channelId);
  assert.ok(channel);
  const save = (vc, description) => new CommunitySync(owner.client, {
    categories: [{name: 'Uncategorized', channels: [{name: channel.name, settings: {vc, description}}]}],
    roles: [], emojis: [],
  }, file, Date.now() + 60000, new URL('./uploads/', file)).run('channels');
  await save(false, 'Disabled');
  const controller = new AbortController();
  const events = [];
  const run = (async () => {
    try {
      for await (const event of bot.client.event.stream([{topic: 'voice', channel_id: channelId.replace('channel05_', ''), cursor: null}], controller.signal)) events.push(event);
    } catch (error) {if (!controller.signal.aborted) throw error;}
  })();
  async function until(predicate) {
    const deadline = Date.now() + 20000;
    while (!predicate()) {assert.ok(Date.now() < deadline, JSON.stringify(events)); await delay(100);}
  }
  try {
    await until(() => events.some(event => event.event === 'subscription_error'));
    const initial = errors.length;
    for (let i = 0; i < 4; i++) await save(false, `Sync change ${i}`);
    await delay(500);
    assert.equal(errors.length, initial, 'suspended feed must not retry denied observations on every sync mutation');
    await save(true, 'Restored');
    await until(() => events.some(event => event.page?.channel_id));
  } finally {controller.abort(); await run;}
});
