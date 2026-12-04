import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, mkdir, writeFile, readFile, copyFile, rm, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {updateLibrary, runCommand} from '../scripts/update-library.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'morsbot-update-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('morsbot-update-test-'));
    await rm(root, {recursive: true, force: true});
  });
  await mkdir(path.join(root, 'scripts'));
  await mkdir(path.join(root, 'release/package'), {recursive: true});
  await writeFile(path.join(root, 'package.json'), JSON.stringify({name: 'update-test', private: true, type: 'module'}));
  await writeFile(path.join(root, 'scripts/build.mjs'), `
    import {writeFile} from 'node:fs/promises';
    import {marker} from '@pulchra/standard-library';
    await writeFile('compiled.txt', marker);
  `);
  const name = 'pulchra-standard-library-0.1.6.tgz';
  const archive = path.join(root, 'release', name);
  async function pack(marker, packageName = '@pulchra/standard-library') {
    await writeFile(path.join(root, 'release/package/package.json'), JSON.stringify({
      name: packageName, version: '0.1.6', type: 'module', exports: './index.mjs',
      scripts: {postinstall: 'node -e "process.exit(1)"'},
    }));
    await writeFile(path.join(root, 'release/package/index.mjs'), `export const marker = ${JSON.stringify(marker)};`);
    await runCommand('tar', ['-czf', archive, '-C', path.join(root, 'release'), 'package']);
  }
  let staging;
  const run = async (command, args, options) => {
    if (command === 'gh') {
      if (args[0] === 'api') return JSON.stringify({tag_name: 'v0.1.6', draft: false, prerelease: false, assets: [{name}]});
      assert.deepEqual(args.slice(0, 7), ['release', 'download', 'v0.1.6', '--repo', 'matthewMelang/pulchra-bot-std-lib', '--pattern', name]);
      staging = args.at(-1);
      await copyFile(archive, path.join(staging, name));
      return '';
    }
    // The release fixture has no registry dependencies; npm and the build are real.
    return runCommand(command, args.includes('install') ? [...args, '--offline'] : args, options);
  };
  return {root, name, pack, run, staging: () => staging};
}

test('release update installs the downloaded package, locks it, compiles, and handles replaced same-version assets', async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.root, 'vendor'));
  for (const name of ['pulchra-standard-library-0.1.5.tgz', 'pulchra-bot-0.1.5.tgz', 'unrelated-1.0.0.tgz']) {
    await writeFile(path.join(f.root, 'vendor', name), 'existing archive');
  }
  for (const marker of ['first release', 'replaced release']) {
    await f.pack(marker);
    await updateLibrary({projectRoot: f.root, run: f.run});
    assert.equal(await readFile(path.join(f.root, 'compiled.txt'), 'utf8'), marker);
    const manifest = JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8'));
    assert.equal(manifest.dependencies['@pulchra/standard-library'], `file:vendor/${f.name}`);
    const lock = JSON.parse(await readFile(path.join(f.root, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages['node_modules/@pulchra/standard-library'].version, '0.1.6');
    assert.match(lock.packages['node_modules/@pulchra/standard-library'].integrity, /^sha512-/);
    await access(path.join(f.root, 'vendor', f.name));
    await access(path.join(f.root, 'vendor', 'unrelated-1.0.0.tgz'));
    for (const name of ['pulchra-standard-library-0.1.5.tgz', 'pulchra-bot-0.1.5.tgz']) {
      await assert.rejects(access(path.join(f.root, 'vendor', name)), {code: 'ENOENT'});
    }
    await assert.rejects(access(f.staging()), {code: 'ENOENT'});
  }
});

for (const stage of ['install', 'build']) test(`failed ${stage} retains the old library archive`, async t => {
  const f = await fixture(t);
  await f.pack('new release');
  await mkdir(path.join(f.root, 'vendor'));
  const old = path.join(f.root, 'vendor', 'pulchra-standard-library-0.1.5.tgz');
  await writeFile(old, 'old archive');
  await assert.rejects(updateLibrary({projectRoot: f.root, run: (command, args, options) => {
    if ((stage === 'install' && args.includes('install')) || (stage === 'build' && args.includes('scripts/build.mjs'))) {
      throw new Error(`${stage} failed`);
    }
    return f.run(command, args, options);
  }}), new RegExp(`${stage} failed`));
  assert.equal(await readFile(old, 'utf8'), 'old archive');
});

test('unavailable releases and failed downloads leave dependencies untouched', async t => {
  const f = await fixture(t);
  const original = await readFile(path.join(f.root, 'package.json'), 'utf8');
  await assert.rejects(updateLibrary({projectRoot: f.root, run: async () => {throw new Error('HTTP 404');}}), /published stable release/);
  await assert.rejects(updateLibrary({projectRoot: f.root, run: (command, args, options) => {
    if (command === 'gh' && args[0] === 'release') throw new Error('Download interrupted');
    return f.run(command, args, options);
  }}), /Download interrupted/);
  assert.equal(await readFile(path.join(f.root, 'package.json'), 'utf8'), original);
  await assert.rejects(access(path.join(f.root, 'vendor')), {code: 'ENOENT'});
});

test('a mismatched release package is rejected before installation', async t => {
  const f = await fixture(t);
  await f.pack('wrong package', '@pulchra/something-else');
  await assert.rejects(updateLibrary({projectRoot: f.root, run: f.run}), /does not match/);
  await assert.rejects(access(path.join(f.root, 'vendor')), {code: 'ENOENT'});
  await assert.rejects(access(f.staging()), {code: 'ENOENT'});
});
