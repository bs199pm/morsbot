import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, mkdir, writeFile, readFile, cp, rm, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'morsbot-reset-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await mkdir(path.join(root, 'scripts'));
  await cp(new URL('../scripts/reset.ps1', import.meta.url), path.join(root, 'scripts/reset.ps1'));
  const env = {...process.env};
  delete env.MORSBOT_INVITE; delete env.MORSBOT_INVITES;
  const run = (hosts = false) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `${hosts === 'real' ? '' : `function Get-Process { ${hosts ? "[pscustomobject]@{Id=123; Path=(Join-Path (Get-Location) 'node_modules\\@pulchra\\standard-library\\bin\\pulchra-host.exe')}" : ''} };`} & ./scripts/reset.ps1`],
  {cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 20000});
  return {root, run};
}

test('terminal reset clears restored memberships and multiline invites while preserving unrelated configuration', async t => {
  const {root, run} = await fixture(t);
  const account = path.join(root, 'original-account');
  for (const dir of ['.morsbot', 'original-account']) {
    await mkdir(path.join(root, dir, 'native/Pulchra/communities/community_old'), {recursive: true});
    await mkdir(path.join(root, dir, 'modules/levels'), {recursive: true});
    await writeFile(path.join(root, dir, 'modules/levels/old.json'), '{}');
    await writeFile(path.join(root, dir, 'account.json'), '{}');
    await writeFile(path.join(root, dir, 'connection.json'), '{}');
  }
  const launch = JSON.stringify({accountDataRoot: account});
  await writeFile(path.join(root, '.morsbot/launch.json'), launch);
  await writeFile(path.join(root, '.env'), 'KEEP="value"\r\nMORSBOT_INVITE=old\r\nexport MORSBOT_INVITES="first\r\nsecond" # old invites\r\nAFTER=ok\r\n');
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  for (const dir of ['.morsbot', 'original-account']) {
    for (const name of ['native', 'modules', 'account.json', 'connection.json']) {
      await assert.rejects(access(path.join(root, dir, name)), {code: 'ENOENT'});
    }
  }
  assert.equal(await readFile(path.join(root, '.env'), 'utf8'), 'KEEP="value"\r\nAFTER=ok\r\n');
  assert.equal(await readFile(path.join(root, '.morsbot/launch.json'), 'utf8'), launch);
  // Exercise the actual startup probe: it must find neither an account nor an invite.
  await writeFile(path.join(root, 'bot.mjs'), 'export default {auth: {invite: process.env.MORSBOT_INVITE, invites: process.env.MORSBOT_INVITES?.split(/[\\s,]+/).filter(Boolean)}};');
  const env = {...process.env};
  delete env.MORSBOT_INVITE; delete env.MORSBOT_INVITES;
  const probe = spawnSync(process.execPath, [fileURLToPath(new URL('../node_modules/@pulchra/standard-library/cli/config.mjs', import.meta.url)), path.join(root, 'bot.mjs'), account],
    {cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 20000});
  assert.equal(probe.status, 0, probe.stderr);
  assert.deepEqual(JSON.parse(probe.stdout), {hasInvite: false});
  assert.equal(run().status, 0, 'reset is repeatable');
});

test('terminal reset refuses a project-root target before modifying invites', async t => {
  const {root, run} = await fixture(t);
  await mkdir(path.join(root, '.morsbot'));
  await writeFile(path.join(root, '.morsbot/launch.json'), JSON.stringify({accountDataRoot: root}));
  await writeFile(path.join(root, '.env'), 'MORSBOT_INVITE=old');
  assert.notEqual(run().status, 0);
  assert.equal(await readFile(path.join(root, '.env'), 'utf8'), 'MORSBOT_INVITE=old');
});

test('terminal reset refuses a running host before modifying state', async t => {
  const {root, run} = await fixture(t);
  await writeFile(path.join(root, '.env'), 'MORSBOT_INVITE=old');
  assert.notEqual(run(true).status, 0);
  assert.equal(await readFile(path.join(root, '.env'), 'utf8'), 'MORSBOT_INVITE=old');
});

test('terminal reset works with the real Desktop host running', async t => {
  const {root, run} = await fixture(t);
  await mkdir(path.join(root, '.morsbot/native'), {recursive: true});
  await writeFile(path.join(root, '.morsbot/connection.json'), '{}');
  await writeFile(path.join(root, '.env'), 'MORSBOT_INVITE=old');
  const result = run('real');
  assert.equal(result.status, 0, result.stderr);
  await assert.rejects(access(path.join(root, '.morsbot/connection.json')), {code: 'ENOENT'});
  assert.equal(await readFile(path.join(root, '.env'), 'utf8'), '');
});
