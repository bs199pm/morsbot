import assert from 'node:assert/strict';
import {mkdtemp, cp, rm, readFile, realpath, access} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));
const project = await mkdtemp(path.join(tmpdir(), 'morsbot-standalone-'));
const npm = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
async function run(command, args) {
  const child = spawn(command, args, {cwd: project, windowsHide: true, stdio: 'inherit'});
  const [code] = await once(child, 'close');
  assert.equal(code, 0, `${path.basename(command)} ${args.join(' ')} failed`);
}
try {
  const manifest = JSON.parse(await readFile(path.join(source, 'package.json'), 'utf8'));
  assert.equal(manifest.workspaces, undefined);
  assert.match(manifest.dependencies['@pulchra/standard-library'], /^file:vendor\/pulchra-standard-library-[\d.]+\.tgz$/);
  for (const entry of ['scripts', 'modules', 'test', 'assets', 'vendor', 'package.json', 'package-lock.json',
    'tsconfig.json', 'commands.ts', 'bot.mjs']) {
    await cp(path.join(source, entry), path.join(project, entry), {recursive: true});
  }
  await assert.rejects(access(path.join(project, 'lib')), {code: 'ENOENT'});
  // A fresh install proves that neither the original project nor a library checkout is needed.
  await run(process.execPath, [npm, 'ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund',
    '--cache', path.join(source, '.npm-cache'), '--logs-max=0']);
  const installed = path.join(project, 'node_modules/@pulchra/standard-library');
  assert.equal(await realpath(installed), installed);
  await run(process.execPath, ['scripts/build.mjs']);
  await run(process.execPath, ['--test', 'test/morsbot.test.mjs', 'test/clear.test.mjs', 'test/restart.test.mjs', 'test/invite-config.test.mjs']);
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(project, 'scripts/start.ps1'), '-Check']);
  console.log('PASS standalone Morsbot: fresh tarball install, compilation, production command tests and native host check.');
} finally {
  assert.equal(path.dirname(path.resolve(project)), path.resolve(tmpdir()));
  assert.ok(path.basename(project).startsWith('morsbot-standalone-'));
  await rm(project, {recursive: true, force: true});
}
