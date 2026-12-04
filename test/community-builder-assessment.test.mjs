import test from 'node:test';
import assert from 'node:assert/strict';
import {CommunitySync} from '../.build/modules/community-builder/sync.js';
import {parseSetup} from '../.build/modules/community-builder/config.js';

test('categories remain verified when the channel directory cannot be read', async () => {
  const setup = parseSetup({categories: {General: {Chat: {}}}});
  const community = {
    async query({kind}) {
      if (kind === 'channels') throw new Error('Waiting for channel access');
      return {kind, args: {value: {rows: [{name: 'General', position: '0'}]}}};
    }
  };
  const sync = new CommunitySync({community}, setup, new URL('.', import.meta.url), Date.now() + 60000);
  const result = await sync.assess();
  assert.equal(result.categories.percent, 100);
  assert.equal(result.channels.error, 'Could not load channels: Waiting for channel access');
});
