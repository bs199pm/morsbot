import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {CommunityHistory} from '../desktop/history.mjs';
import {eventCount, observeClient} from '../desktop/telemetry.mjs';

test('metrics count delivered records, exclude empty/status frames, without host latency probes', async () => {
  const frames = [{event:'status'}, {page:{changes:[]}}, {page:{changes:[{},{}]}}, {page:{rows:[{}]}}, {page:{snapshot:{channels:[]}}}];
  assert.deepEqual(frames.map(eventCount), [0,0,2,1,1]);
  const signal = new AbortController(), samples = [];
  let now = 10, calls = 0;
  const original = async function* () {yield* frames;};
  const client = {event:{stream:original}, async getSession() {calls++; now = 35;}};
  observeClient(client, {signal:signal.signal, clock:() => now, report:sample => samples.push(sample)});
  const delivered = []; for await(const frame of client.event.stream()) delivered.push(frame);
  assert.deepEqual(delivered, frames);
  assert.equal(calls, 0);
  assert.deepEqual(samples, [{events:2},{events:1},{events:1}]);
  signal.abort(); assert.equal(client.event.stream, original);
});

test('24-hour metrics persist, use weighted latency, expire, and reset', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'morsbot-metrics-'));
  t.after(() => rm(directory, {recursive:true,force:true}));
  let now = 1800000000;
  const history = new CommunityHistory(directory, () => now); await history.load();
  history.add('__global','info',now-120); history.add('__global','error',now); history.add('__global','warn',now);
  history.metric({events:3,latencyMs:20},now-120);
  history.metric({events:7,latencyMs:80},now);
  const receipt = (invocationId, elapsedMs, time = now) => ({source:'sdk.command_display', communityId:'community', invocationId,
    fields:{event:'command_displayed',elapsedMs,acknowledgedAt:time*1000}});
  history.displayed(receipt('a',20,now-120)); history.displayed(receipt('b',80)); history.displayed(receipt('c',20));
  history.displayed(receipt('a',20,now-120));
  await history.flush();
  const restored = new CommunityHistory(directory, () => now); await restored.load();
  restored.displayed(receipt('b',80));
  const m = restored.snapshot('__global');
  assert.equal(m.total,3); assert.equal(m.error,1); assert.equal(m.warn,1); assert.equal(m.events,10);
  assert.equal(m.displayTotalMs/m.displaySamples,40); assert.equal(m.displaySamples,3);
  now += 86400;
  assert.equal(restored.snapshot('__global').events,0); assert.equal(restored.snapshot('__global').displaySamples,0);
  restored.metric({events:1},now); await restored.clear(); assert.equal(restored.snapshot('__global').events,0);
});
