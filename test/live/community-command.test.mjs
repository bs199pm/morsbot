import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {newOperationId} from '@pulchra/standard-library';
import {permissionMask, slashCommands} from '@pulchra/standard-library/commands';
import {runClient} from '../../node_modules/@pulchra/standard-library/src/event.mjs';
import {CommunityBuilderModule} from '../../.build/modules/community-builder.js';
import productionBot from '../../bot.mjs';
import {createFixture} from './fixture.mjs';

test('/community is delivered through the bot event stream and returns its private card', {timeout:180000}, async t => {
  const recent = [];
  const {owner, bot, channelId} = await createFixture(t, {grantUserRole:false, includeUser:false,
    botPermissions:permissionMask(productionBot.requestedPermissions),
    onNativeLog(name, message) { recent.push(`[${name}] ${message}`); if (recent.length > 40) recent.shift(); },
  });
  const directory = await mkdtemp(path.resolve('.test-output/community-command-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const file = pathToFileURL(path.join(directory, 'setup.json'));
  await writeFile(file, await readFile(new URL('../../modules/community-builder/setup.json', import.meta.url)));
  const module = new CommunityBuilderModule(file);
  const stop = new AbortController(), ready = Promise.withResolvers();
  const running = runClient(bot.client, {commands:slashCommands(module), onReady:ready.resolve},
    {signal:stop.signal, log:line => recent.push(`[bot-events] ${line}`)});
  running.catch(ready.reject);
  try {
    await ready.promise;
    const deadline = Date.now() + 30000;
    let revision;
    while (!revision) {
      const catalog = await owner.client.command.request({kind:'catalog', channel_id:channelId});
      revision = catalog.rows[0]?.id;
      assert.ok(Date.now() < deadline, 'Command catalog did not reach the desktop peer');
      if (!revision) await delay(100);
    }
    const invocation = newOperationId(), started = Date.now();
    await owner.client.command.request({kind:'write', operation_id:invocation, channel_id:channelId,
      action:{kind:'invoke', bot:bot.client.authorId, catalog_revision:revision,
        name:'community', arguments:{}, expires_at_ms:started + 30000}});
    for (;;) {
      const result = await owner.client.command.request({kind:'status', invocation_id:invocation});
      if (result.state === 'completed') {
        assert.ok(result.response_embed, 'The response must contain the community card');
        t.diagnostic(`Private community card returned in ${Date.now() - started}ms`);
        break;
      }
      assert.ok(Date.now() - started < 15000, `No private response; state=${result.state}\n${recent.slice(-40).join('\n')}`);
      await delay(100);
    }
  } finally { stop.abort(); await running; }
});
