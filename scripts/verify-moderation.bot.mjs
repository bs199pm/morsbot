// Live acceptance for the saved moderation configuration.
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
    await delay(10000);
    const file = new URL('../modules/community-builder/setup.json', import.meta.url);
    const setup = parseSetup(JSON.parse(await readFile(file, 'utf8')));
    const make = () => new CommunitySync(client, setup, file, Date.now() + 300000,
      new URL('../modules/community-builder/uploads/', import.meta.url));
    const authority = await client.permission.admin({kind:'list_roles'});
    result.delegable = authority.delegable_permissions;
    result.before = (await make().assess()).moderation;
    const work = make();
    for (const section of ['moderation']) {
      console.log('MODERATION_SYNC ' + section);
      await work.run(section);
    }
    await delay(15000);
    result.metrics = await make().assess();
    const repeated = make();
    await repeated.run('moderation');

    result.repeatWrites = repeated.created + repeated.updated;
    result.passed = ['moderation'].every(section =>
      result.metrics[section].percent === 100 && !result.metrics[section].error)
      && result.repeatWrites === 0;
  } catch (error) { result.error = error.message; result.status = error.status; }
  finally {
    await mkdir(new URL('../test-results/', import.meta.url), {recursive:true});
    await writeFile(new URL('../test-results/moderation-live.json', import.meta.url), JSON.stringify(result,null,2));
    console.log('MODERATION_RESULT ' + JSON.stringify(result));
    if (!result.passed) process.exitCode = 1;
    process.emit('SIGINT');
  }
}

