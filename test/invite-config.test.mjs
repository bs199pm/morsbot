import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

test('Morsbot loads multiple invites from .env through its installed launcher without prompting', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'morsbot-invites-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const loader = new URL('../node_modules/@pulchra/standard-library/cli/config.mjs', import.meta.url);
  const bot = fileURLToPath(new URL('../bot.mjs', import.meta.url));
  const env = {...process.env};
  delete env.MORSBOT_INVITE; delete env.MORSBOT_INVITES;
  for (const separator of [', ', '\n']) {
    await writeFile(path.join(root, '.env'), `MORSBOT_INVITES="pulchra://join/first${separator}pulchra://join/second${separator}pulchra://join/first"\n`);
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import {loadBot, resolveConfiguration} from ${JSON.stringify(loader.href)};
      const bot = await loadBot(${JSON.stringify(bot)});
      assert.deepEqual(resolveConfiguration({}, bot).invites, ['pulchra://join/first', 'pulchra://join/second']);
    `], {cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 20000});
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const prompt = spawnSync(process.execPath, [fileURLToPath(loader), bot],
      {cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 20000});
    assert.equal(prompt.status, 0, prompt.stderr || prompt.error?.message);
    assert.equal(JSON.parse(prompt.stdout).hasInvite, true);
    assert.ok(!prompt.stdout.includes('pulchra://'), 'Prompt probe does not disclose invite links');
  }
});
