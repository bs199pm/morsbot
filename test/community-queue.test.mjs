import assert from 'node:assert/strict';
import test from 'node:test';
import {createCommunityQueue} from '../.build/modules/shared/community-queue.js';

test('community queues preserve order while other communities and modules remain independent', async () => {
  const queue = createCommunityQueue(), otherModule = createCommunityQueue();
  const gate = Promise.withResolvers(), started = Promise.withResolvers(), calls = [];
  const first = queue('a', async () => {calls.push('first'); started.resolve(); await gate.promise;});
  await started.promise;
  const second = queue('a', async () => {calls.push('second');});
  try {
    await Promise.all([
      queue('b', async () => {calls.push('other community');}),
      otherModule('a', async () => {calls.push('other module');}),
    ]);
    assert.deepEqual(calls, ['first', 'other community', 'other module']);
  } finally {gate.resolve();}
  await Promise.all([first, second]);
  assert.equal(calls.at(-1), 'second');
});

test('failed work rejects its caller without blocking queued or later work', async () => {
  const queue = createCommunityQueue(), calls = [];
  const failed = queue('a', async () => {throw new Error('write failed');});
  const next = queue('a', async () => {calls.push('next');});
  await assert.rejects(failed, /write failed/);
  await next;
  await queue('a', async () => {calls.push('later');});
  assert.deepEqual(calls, ['next', 'later']);
});
