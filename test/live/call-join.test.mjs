import test from 'node:test';
import assert from 'node:assert/strict';
import {createFixture} from './fixture.mjs';
import {request} from '../../.build/modules/music/runtime.mjs';

test('native music admission can recover a lost join response', {timeout: 120000}, async t => {
  try {
    const {owner, bot, channelId} = await createFixture(t, {botPermissions: '195'});
    const channel = {channel_id: 'channel05_' + channelId};
    for (const peer of [owner, bot]) {
      await request(peer.client, 'handshake_request', {extension: 'pulchra.calls.v1'}, 'handshake_response');
    }
    const started = await request(owner.client, 'start_request', channel, 'session_response');
    const joined = await request(bot.client, 'join_request', channel, 'session_response');
    assert.equal(joined.call_id, started.call_id);
    // The first response can be lost or rejected after the join committed.
    // Retrying must recover that session, without replaying a remote start.
    const recovered = await request(bot.client, 'join_request', channel, 'session_response');
    assert.equal(recovered.call_id, joined.call_id);
    assert.deepEqual(recovered.participants, joined.participants);
    await request(bot.client, 'leave_request', {call_id: joined.call_id, generation: joined.generation}, 'ack_response');
  } catch (error) {
    console.error('CALL_JOIN_FAILURE', error);
    throw error;
  }
});
