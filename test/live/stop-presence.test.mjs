import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createFixture} from './fixture.mjs';

test('stopping the bot delivers offline presence before online expiry', {timeout:180000}, async t => {
  const {owner, bot, open} = await createFixture(t, {includeUser:false});
  const presence = async () => (await owner.client.community.realtimeSnapshot())
    .find(row => row.identity_id === bot.client.authorId)?.presence;
  async function expectPresence(expected, timeout) {
    const deadline = Date.now() + timeout;
    let actual;
    do {
      actual = await presence();
      if (actual === expected) return;
      await delay(100);
    } while (Date.now() < deadline);
    assert.equal(actual, expected);
  }
  await bot.client.community.updatePresence({presence:'online'});
  await expectPresence('online', 15000);
  const streamStop = new AbortController();
  const stream = owner.client.event.stream([{topic:'realtime'}],
    AbortSignal.any([t.signal, streamStop.signal, AbortSignal.timeout(10000)]));
  t.after(async () => {streamStop.abort(); await stream.return();});
  async function nextPresence(expected) {
    for (;;) {
      const {done, value:event} = await stream.next();
      assert.equal(done, false, `Realtime stream ended before ${expected}`);
      if (event.event === 'snapshot' && event.profiles.some(row =>
        row.identity_id === bot.client.authorId && row.presence === expected)) return;
    }
  }
  await nextPresence('online');
  const started = Date.now();
  const result = await bot.stop();
  assert.equal(result.code, 0, 'shutdown must finish before the SDK force-kill deadline');
  await expectPresence('offline', 2000);
  await nextPresence('offline');
  streamStop.abort(); await stream.return();
  assert.ok(Date.now() - started < 5000, 'offline must arrive without waiting for presence expiry');
  const restarted = await open('bot');
  await expectPresence('online', 15000);
  assert.equal((await restarted.stop()).code, 0);
  await expectPresence('offline', 2000);
});
