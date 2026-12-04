// Read-only saved-community acceptance: no builder synchronization or uploads.
import bot from '../bot.mjs';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {CommunitySync} from '../.build/modules/community-builder/sync.js';
import {parseSetup} from '../.build/modules/community-builder/config.js';

export default {...bot, async onReady(client, options) {
  await bot.onReady?.(client, options);
  setTimeout(() => void verify(client), 1000);
}};

async function verify(client) {
  const result = {passed:false};
  try {
    if (process.env.MORSBOT_HISTORY_SYNC_WAIT) await delay(Number(process.env.MORSBOT_HISTORY_SYNC_WAIT));
    const file = new URL('../modules/community-builder/setup.json', import.meta.url);
    const setup = parseSetup(JSON.parse(await readFile(file, 'utf8')));
    const started = Date.now(), deadline = started + 600000;
    let lastProgress = 0;
    while (Date.now() < deadline) {
      let after = '', names = new Set();
      do {
        const page = await client.asset.get({kind:'emojis', after});
        for (const row of page.rows) names.add(row.name);
        after = page.next ?? '';
      } while (after);
      result.emojis = {matched:setup.emojis.filter(row => names.has(row.name)).length,
        configured:setup.emojis.length, catalog:names.size};
      if (Date.now() - lastProgress > 30000) {
        console.log('HISTORY_PROGRESS ' + JSON.stringify(result.emojis));
        lastProgress = Date.now();
      }
      if (result.emojis.matched === result.emojis.configured) break;
      await delay(3000);
    }
    result.elapsedMs = Date.now() - started;
    const assessment = new CommunitySync(client, setup, file, Date.now() + 120000,
      new URL('../modules/community-builder/uploads/', import.meta.url));
    result.channelDifferences = [];
    const score = assessment.score.bind(assessment);
    assessment.score = (baseline, section, key, checks) => {
      if (section === 'channels' && checks.some(value => !value)) {
        result.channelDifferences.push({name:key, checks});
      }
      return score(baseline, section, key, checks);
    };
    result.metrics = await assessment.assess();
    result.passed = result.metrics.emojis.matched === setup.emojis.length && !result.metrics.emojis.error;
  } catch (error) { result.error = error.message; }
  finally {
    await mkdir(new URL('../test-results/', import.meta.url), {recursive:true});
    await writeFile(new URL('../test-results/builder-history.json', import.meta.url), JSON.stringify(result, null, 2));
    console.log('HISTORY_RESULT ' + JSON.stringify(result));
    if (!result.passed) process.exitCode = 1;
    if (!process.env.MORSBOT_HISTORY_EXTERNAL_STOP) process.emit('SIGINT');
  }
}
