import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, mkdir, copyFile, rm, readdir, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const repository = 'matthewMelang/pulchra-bot-std-lib';
const root = fileURLToPath(new URL('../', import.meta.url));

export async function runCommand(command, args, {cwd, capture = false} = {}) {
  const child = spawn(command, args, {cwd, windowsHide: true,
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit']});
  let output = '';
  if (capture) child.stdout.setEncoding('utf8').on('data', chunk => {output += chunk;});
  const [code] = await once(child, 'close');
  if (code !== 0) throw new Error(`${path.basename(command)} exited with code ${code}.`);
  return output;
}

export async function updateLibrary({projectRoot = root, run = runCommand} = {}) {
  let release;
  try {
    release = JSON.parse(await run('gh', ['api', `repos/${repository}/releases/latest`], {capture: true}));
  } catch (error) {
    throw new Error(`Cannot read the latest stable release from ${repository}. Install GitHub CLI, run gh auth login with access to this private repository, and ensure it has a published stable release. Dependencies were not changed.`, {cause: error});
  }
  const assets = release.assets?.filter(asset => /^pulchra-standard-library-\d+\.\d+\.\d+\.tgz$/.test(asset.name));
  if (release.draft || release.prerelease || typeof release.tag_name !== 'string' || assets?.length !== 1) {
    throw new Error('The latest stable release must contain exactly one pulchra-standard-library-VERSION.tgz asset. Dependencies were not changed.');
  }
  const asset = assets[0];
  const staging = await mkdtemp(path.join(tmpdir(), 'morsbot-library-update-'));
  try {
    console.log(`Downloading ${asset.name} from ${repository} (${release.tag_name})...`);
    await run('gh', ['release', 'download', release.tag_name, '--repo', repository,
      '--pattern', asset.name, '--dir', staging]);
    const archive = path.join(staging, asset.name);
    const manifest = JSON.parse(await run('tar', ['-xOf', archive, 'package/package.json'], {capture: true}));
    if (manifest.name !== '@pulchra/standard-library' || asset.name !== `pulchra-standard-library-${manifest.version}.tgz`) {
      throw new Error('The release archive does not match the standard-library package and version. Dependencies were not changed.');
    }
    await mkdir(path.join(projectRoot, 'vendor'), {recursive: true});
    await copyFile(archive, path.join(projectRoot, 'vendor', asset.name));
    const npm = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    await run(process.execPath, [npm, 'install', `./vendor/${asset.name}`, '--ignore-scripts',
      '--no-audit', '--no-fund', '--cache', './.npm-cache', '--logs-max=0'], {cwd: projectRoot});
    await run(process.execPath, ['scripts/build.mjs'], {cwd: projectRoot});
    const project = await realpath(projectRoot);
    const vendor = await realpath(path.join(project, 'vendor'));
    if (vendor !== path.join(project, 'vendor')) throw new Error('Archive cleanup requires vendor to be inside the project.');
    for (const entry of await readdir(vendor, {withFileTypes: true})) {
      // pulchra-bot was the former name of the standard-library bundle.
      if (entry.isFile() && entry.name !== asset.name
          && /^(pulchra-standard-library|pulchra-bot)-\d+\.\d+\.\d+\.tgz$/.test(entry.name)) {
        await rm(path.join(vendor, entry.name));
        console.log(`Removed superseded archive ${entry.name}.`);
      }
    }
    console.log(`Installed @pulchra/standard-library ${manifest.version} and compiled Morsbot. Restart Morsbot to load the update.`);
  } finally {
    if (path.dirname(staging) !== path.resolve(tmpdir()) || !path.basename(staging).startsWith('morsbot-library-update-')) {
      throw new Error('Unexpected download staging path.');
    }
    await rm(staging, {recursive: true, force: true});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  updateLibrary().catch(error => {console.error(error.message); process.exitCode = 1;});
}
