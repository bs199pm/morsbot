import assert from 'node:assert/strict';
import test from 'node:test';
import {writeFile} from 'node:fs/promises';
import {AsyncLocalStorage} from 'node:async_hooks';
import {communityFixture} from './helpers/community-fixture.mjs';

test('/community Sync all sends individual actions and waits for each response', async t => {
  const setup = {
    roles: [{name: 'Readers'}, {name: 'Writers'}],
    categories: {General: {One: {imageURL: 'icon.png'}, Two: {anon: true, vc: false}}},
    emojis: [{name: 'spark', imageURL: 'icon.png'}, {name: 'wave', imageURL: 'icon.png'}],
  };
  const f = await communityFixture(setup); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('sequential upload fixture'));
  f.community.structure = async () => {throw new Error('Sync must use individual commands');};
  let active = 0, peak = 0;
  // The fixture's combined icon endpoint calls its settings fake internally.
  const insideEndpoint = new AsyncLocalStorage();
  for (const api of [f.community, f.permission, f.channel, f.asset]) {
    for (const [name, original] of Object.entries(api)) {
      if (name === 'structure' || typeof original !== 'function') continue;
      api[name] = async (...args) => {
        if (insideEndpoint.getStore()) return original(...args);
        peak = Math.max(peak, ++active);
        try {
          await new Promise(resolve => setTimeout(resolve, 10));
          return await insideEndpoint.run(true, () => original(...args));
        } finally {active--;}
      };
    }
  }
  await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(peak, 1, 'no API operations may overlap');
  assert.equal(active, 0);
  assert.ok(f.groups.some(row => row.name === 'General'));
  assert.ok(f.roles.some(row => row.name === 'Readers'));
  assert.ok(f.roles.some(row => row.name === 'Writers'));
  assert.equal(f.writes.filter(row => row.kind === 'emoji').length, 2);
  assert.ok(f.settings.get(f.channels.find(row => row.name === 'One').channel_id).icon);
  assert.ok(f.anonymous.has(f.channels.find(row => row.name === 'Two').channel_id));
  const count = f.writes.length;
  await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(f.writes.length, count, 'a repeated sync makes no additional writes');
  assert.equal(peak, 1);
});
