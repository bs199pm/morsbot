import yaml from 'js-yaml';
import {macUpdateMessage, verifyUpdate} from '../desktop/update-signature.mjs';
import {installerDigest, signedUpdateMessage, windowsUpdateMessage} from '../desktop/windows-update-signature.mjs';
import {readFile, writeFile, stat, readdir} from 'node:fs/promises';
import {text} from 'node:stream/consumers';
import {spawn, spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
async function hashFile(file) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
import {distDirectory,latestLocalRelease} from './dist-directory.mjs';
import {cleanDist} from './clean-dist.mjs';
import {acquireReleaseLock} from './release-lock.mjs';

export const repository = 'bs199pm/morsbot';
const root = fileURLToPath(new URL('../', import.meta.url));
const versionPattern = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const compare = (a, b) => {
  const left = a.replace(/^v/, '').split('.').map(Number), right = b.replace(/^v/, '').split('.').map(Number);
  return left[0]-right[0] || left[1]-right[1] || left[2]-right[2];
};
export function nextVersion(versions) {
  const latest = versions.filter(v => versionPattern.test(v)).sort(compare).at(-1);
  if (!latest) throw new Error('Missing version baseline.');
  const parts = latest.replace(/^v/, '').split('.').map(Number);
  if (!parts.every(Number.isSafeInteger) || !Number.isSafeInteger(parts[2]+1)) throw new Error('Invalid version.');
  return `${parts[0]}.${parts[1]}.${parts[2]+1}`;
}
// A local/offline or interrupted build has already used its version even when
// acceptance has not produced release.json. Never reuse or regress past it.
export async function nextBuildVersion(projectRoot, versions) {
  const candidates=[...versions];
  for(const folder of ['dist','.package-work']) {
    let entries;
    try {entries=await readdir(path.join(projectRoot,folder),{withFileTypes:true});}
    catch(error){if(error.code==='ENOENT')continue;throw error;}
    candidates.push(...entries.filter(entry=>entry.isDirectory()).map(entry=>entry.name.replace(/^output-/,'')));
  }
  return nextVersion(candidates);
}
export function expiredReleases(rows, tag) {
  if (!Array.isArray(rows) || rows.some(r => !Number.isSafeInteger(r?.id) || r.id < 1 || typeof r.tag_name !== 'string'
    || typeof r.draft !== 'boolean' || typeof r.prerelease !== 'boolean')) throw new Error('Invalid release inventory.');
  const stable = rows.filter(r => !r.draft && !r.prerelease && r.tag_name.startsWith('v') && versionPattern.test(r.tag_name))
    .sort((a,b) => compare(b.tag_name, a.tag_name));
  if (!stable.slice(0,5).some(r => r.tag_name === tag)) throw new Error('New release missing; retention stopped.');
  return stable.slice(5);
}
function run(command, args, {capture = false, env = {}} = {}) {
  const result = spawnSync(command, args, {cwd:root, windowsHide:true, encoding:'utf8',
    stdio:capture ? ['ignore','pipe','inherit'] : 'inherit', env:{...process.env,...env}, maxBuffer:16*1024*1024});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed; release stopped.`);
  return result.stdout?.trim();
}
// Keep the release lock until every started child has settled, including on failure.
async function parallel(jobs, limit = jobs.length) {
  const queue = jobs.values();
  let failure;
  async function worker() {
    for (const job of queue) {
      if (failure) return;
      try { await job(); }
      catch (error) { failure ??= error; return; }
    }
  }
  await Promise.all(Array.from({length: Math.min(limit, jobs.length)}, worker));
  if (failure) throw failure;
}

export async function desktopEditorChecks(task) {
  // Electron 44 extracts its runtime on first require. Finish that shared
  // write before any of the parallel Playwright processes open electron.exe.
  createRequire(import.meta.url)('electron');
  await parallel(['test:desktop-profile','test:desktop-builder','test:desktop-roles'].map(name=>()=>task(name)));
}

const {runTests}=process.env.PULCHRA_TEST_PROGRESS ?
  await import(pathToFileURL(process.env.PULCHRA_TEST_PROGRESS)) : {};
function child(command, args, env = {}, group, {signal,routed,onFailure}={}) {
  if(runTests && group?.startsWith('test:'))
    return runTests(command,args,{...process.env,...env},group,group==='test:release'?undefined:1,root);
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const stdio=onFailure?['inherit','inherit','inherit','ipc']:routed?['pipe','inherit','inherit']:'inherit';
    const proc = spawn(command, args, {cwd: root, windowsHide: true, stdio, env: {...process.env, ...env}});
    if(onFailure)proc.on('message',message=>{if(message==='check-failed')onFailure();});
    if(signal){
      // The route helper owns its SSH tunnel and must close it itself.
      const stop=()=>routed?proc.stdin.end():proc.kill();
      signal.addEventListener('abort',stop,{once:true});
      proc.once('close',()=>signal.removeEventListener('abort',stop));
    }
    proc.once('error', reject);
    proc.once('close', code => code === 0 ? resolve() : reject(Error(`${command} ${args.slice(0,3).join(' ')} failed (${code})`)));
  });
}
export async function upload(...args) {
  return uploadAsset(args);
}
async function uploadAsset(args,signal) {
  const route = process.env.PULCHRA_UPLOAD_COMMAND;
  if (!route || (await stat(args[3])).size < 32_000_000) {
    console.log('GitHub sending Local');
    try { return await child('gh',args,{},undefined,{signal}); }
    finally { console.log('GitHub finished Local'); }
  }
  const [command,...prefix] = JSON.parse(route);
  try {
    await child(command,[...prefix,...args],signal?{PULCHRA_CANCEL_ON_EOF:'1'}:{},undefined,{signal,routed:!!signal});
  } catch (error) {
    // Let the existing inventory check reconcile an uncertain upload first.
    if(!signal?.aborted)delete process.env.PULCHRA_UPLOAD_COMMAND;
    throw error;
  }
}
const git = (...args) => run('git', args, {capture:true});
const gh = (...args) => run('gh', args, {capture:true});
// Retry only read-only inventory queries. A failed write can already have committed.
export function readGithubApi(args, execute=spawnSync, pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)) {
  for(let attempt=1; ; attempt++){
    const result=execute('gh',['api',...args],{cwd:root,windowsHide:true,encoding:'utf8',maxBuffer:16*1024*1024});
    if(result.error)throw result.error;
    if(result.status===0)return result.stdout;
    const reason=result.stderr?.trim() || 'No response';
    if(attempt>=3 || !/error connecting to api\.github\.com|could not resolve host|i\/o timeout|connection reset by peer/i.test(reason))
      throw Error('GitHub inventory read failed: '+reason);
    console.warn('GitHub connection failed. Retrying inventory read ('+attempt+'/2).');
    pause(attempt*1000);
  }
}
const inventory = endpoint => {
  const pages = JSON.parse(readGithubApi([`repos/${repository}/${endpoint}?per_page=100`, '--paginate', '--slurp']));
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new Error('Invalid GitHub inventory.');
  return pages.flat();
};
export async function describeAssets(directory, names) {
  const assets = [];
  for (const name of names) {
    if (path.basename(name) !== name || name.includes('\\') || name.includes(':')) throw new Error('Invalid asset path.');
    const file = path.join(directory, name), info = await stat(file);
    if (!info.isFile() || info.size === 0 || info.size >= 2**31) throw new Error(`Invalid or oversized GitHub asset: ${name}`);
    assets.push({name, bytes:info.size, sha256:await hashFile(file)});
  }
  return assets;
}
function releaseAssets(version) {
  const installer = `Morsbot-${version}-Windows-x64-Setup.exe`;
  return [installer, installer+'.blockmap', 'latest.yml', `Morsbot-${version}-macOS-arm64.zip`, 'morsbot-mac.json',`Morsbot-${version}-Linux-x64.AppImage`,'latest-linux.yml',`Morsbot-${version}-macOS-arm64.dmg`,`Morsbot-${version}-Linux-x64.deb`];
}

const githubClient = {gh, upload, inventory, pause:delay, progress: console.log};
export async function publishBuild(directory, manifest, github = githubClient) {
  if (manifest.repository !== repository || !versionPattern.test(manifest.version) || manifest.version.startsWith('v')
    || !/^[a-f0-9]{40}$/.test(manifest.sourceRevision)) throw new Error('Invalid release manifest.');
  const names = manifest.assets.map(a => a.name);
  if(JSON.stringify(names)!==JSON.stringify(releaseAssets(manifest.version)))
    throw new Error('Expected Windows, macOS and Linux packages and update feeds.');
  const assets = await describeAssets(directory, names);
  if (JSON.stringify(assets) !== JSON.stringify(manifest.assets)) throw new Error('Release assets changed.');
  const metadata = await describeAssets(directory, ['release.json']);
  const sums = [...assets,...metadata].map(a => `${a.sha256}  ${a.name}\n`).join('');
  if (await readFile(path.join(directory,'SHA256SUMS'),'utf8') !== sums) throw new Error('Release checksums changed.');
  assets.push(...metadata, ...await describeAssets(directory,['SHA256SUMS']));
  await transfer(directory,manifest,assets,github);
}

async function transfer(directory,manifest,assets,github,stage) {
  stage?.signal.throwIfAborted();
  const tag = `v${manifest.version}`;
  const download = `https://github.com/${repository}/releases/download/${tag}/Morsbot-${manifest.version}-`;
  async function settled(read, ready) {
    for (let attempt=0; attempt<6; attempt++) {
      const value = read();
      if (ready(value)) return value;
      if (attempt<5) await (github.pause ?? delay)(1000);
    }
    throw new Error('GitHub release verification failed; retry npm run publish. Older releases preserved.');
  }
  let release = github.inventory('releases').find(r => r.tag_name === tag);
  if (github.inventory('tags').some(t => t.name === tag)
    && JSON.parse(github.gh('api',`repos/${repository}/commits/${tag}`)).sha !== manifest.sourceRevision)
    throw new Error('Existing tag differs from source.');
  if (!release) github.gh('release','create',tag,'--repo',repository,'--target',manifest.sourceRevision,'--draft',
    '--title',`Morsbot ${tag}`,'--notes',[
        `[Download for Windows](${download}Windows-x64-Setup.exe). Open the x64 installer.`,
        `[Download for Mac](${download}macOS-arm64.dmg) (Apple silicon). Open the disk image and drag Morsbot to Applications.`,
        `[Download for Linux](${download}Linux-x64.deb) (64-bit Intel/AMD Ubuntu, Debian or Linux Mint). Open the package, select Install, then launch Morsbot from the applications menu.`,
        `[Portable Linux AppImage](${download}Linux-x64.AppImage) for other x64 distributions. Make it executable before opening.`,
        'Updates use ML-DSA-65. Windows Setup has no Authenticode signature. SHA256SUMS contains the release checksums.',
        ...(stage ? [stage.marker] : []),
      ].join('\n\n'));
  release = await settled(() => github.inventory('releases').find(r => r.tag_name === tag), Boolean);
  if (release.target_commitish !== manifest.sourceRevision) throw new Error('Release target differs from source.');
  if(stage && !stage.resumable(release,manifest.sourceRevision))
    throw Error('Refusing to stage files in an unrelated or completed release.');
  const allowed = stage ? releaseAssets(manifest.version) : assets.map(a=>a.name);
  const endpoint = `releases/${release.id}/assets`;
  const remote = github.inventory(endpoint);
  if (remote.some(a => !allowed.includes(a.name))) throw new Error('Unexpected remote assets.');
  // A starter can advertise its final size before the upload finishes.
  const ready = new Set(assets.filter(a => remote.some(r => r.name === a.name && r.digest === 'sha256:'+a.sha256)));
  const sizes = await Promise.all(assets.map(async a => a.bytes ?? (await stat(path.join(directory,a.name))).size));
  const total = sizes.reduce((sum,size) => sum+size,0);
  function report(){
    const bytes = assets.reduce((sum,a,i) => sum+(ready.has(a)?sizes[i]:0),0);
    if(stage)return stage.report(ready.size,assets.length,bytes,total);
    github.progress?.(`GitHub assets: ${ready.size}/${assets.length} ${bytes}/${total}`);
  }
  report();
  await parallel(assets.map(asset => async () => {
    if(ready.has(asset))return;
    let existing = remote.find(a => a.name === asset.name);
    for (let attempt=1; ; attempt++) {
      stage?.signal.throwIfAborted();
      if (existing?.digest === `sha256:${asset.sha256}`) break;
      if (!release.draft) throw new Error('Published release is incomplete or differs from local assets.');
      if (existing) {
        // Interrupted starter assets may already advertise the full intended size.
        const replace = stage && existing.state==='uploaded' && /^sha256:[a-f0-9]{64}$/.test(existing.digest);
        if ((!replace && (existing.state !== 'starter' || existing.digest)) || !Number.isSafeInteger(existing.id) || existing.id < 1)
          throw new Error(`Uploaded asset differs: ${asset.name}`);
        github.gh('api','--method','DELETE',`repos/${repository}/releases/assets/${existing.id}`);
      }
      try {
        const args=['release','upload',tag,path.join(directory,asset.name),'--repo',repository];
        if(stage && github.upload===upload)await uploadAsset(args,stage.signal);
        else await (github.upload ?? github.gh)(...args);
        break;
      } catch (error) {
        stage?.signal.throwIfAborted();
        await (github.pause ?? delay)(1000 * 2**(attempt-1));
        stage?.signal.throwIfAborted();
        existing = github.inventory(endpoint).find(a => a.name === asset.name);
        if (existing?.digest === `sha256:${asset.sha256}`) break;
        if (attempt >= 4) throw error;
        console.warn(`Retrying upload of ${asset.name} (attempt ${attempt+1}/4).`);
      }
    }
    ready.add(asset);
    report();
  }), 3);
  await settled(() => github.inventory(`releases/${release.id}/assets`), rows => (stage || rows.length === assets.length)
    && assets.every(a => rows.some(r => r.name === a.name && r.digest === `sha256:${a.sha256}`)));
  if (stage) return;
  if (release.draft) github.gh('release','edit',tag,'--repo',repository,'--draft=false','--latest');
  const rows = await settled(() => github.inventory('releases'), rows => rows.some(r => r.tag_name === tag && !r.draft));
  const commit = JSON.parse(github.gh('api',`repos/${repository}/commits/${tag}`));
  if (commit.sha !== manifest.sourceRevision) throw new Error('Published tag differs from source; retention stopped.');
  for (const old of expiredReleases(rows,tag)) github.gh('release','delete',old.tag_name,'--repo',repository,'--yes','--cleanup-tag');
  console.log(`Published https://github.com/${repository}/releases/tag/${tag}`);
}
function platformFiles(version,platform){
  const [win,block,winFeed,mac,macFeed,linux,linuxFeed,dmg,deb]=releaseAssets(version);
  return {Windows:[win,winFeed,block],macOS:[mac,macFeed,dmg],Linux:[linux,linuxFeed,deb]}[platform];
}

async function verifyPlatform(directory,version,platform){
  const [binary,feed]=platformFiles(version,platform);
  const raw=await readFile(path.join(directory,feed),'utf8');
  const info=platform==='macOS'?JSON.parse(raw):yaml.load(raw);
  if(platform==='macOS')await verifyUpdate(macUpdateMessage(info),info.signature);
  else {
    const message=platform==='Linux'?signedUpdateMessage(info,'linux'):windowsUpdateMessage(info);
    await verifyUpdate(message,info.morsbotSignature);
    if(info.path!==binary)throw Error('Unexpected signed package name');
  }
  if(info.version!==version || await installerDigest(path.join(directory,binary))!==info.sha512)
    throw Error(platform+' package differs from signed update metadata');
}

export function morsbotDraft(queue,directory,version,sourceRevision,github=githubClient){
  const controller=new AbortController();
  const {signal}=controller;
  const pending=queue.draftQueue(directory,(assets,report)=>
    transfer(directory,{version,sourceRevision},assets,github,{...queue,report,signal}),file=>{
      signal.throwIfAborted();
      return queue.scan(file);
    });
  return {
    cancel:()=>controller.abort(),
    add(platform){
      if(signal.aborted)return;
      pending.add(platform,async()=>{
        await verifyPlatform(directory,version,platform);
        return describeAssets(directory,platformFiles(version,platform));
      });
    },
    async finish(){
      try {await pending.finish();}
      catch(error){if(!signal.aborted)throw error;}
    }
  };
}

async function main() {
  const args = process.argv.slice(2);
  const waitForFrontend = args.length===2 && args[0]==='--package-only' && args[1]==='--wait-for-frontend';
  if(waitForFrontend)args.pop();
  if (args.length > 1 || (args.length && !['--publish-only', '--package-only'].includes(args[0]))) throw new Error('Use npm run release [-- --package-only] or npm run publish.');
  const packageOnly = args[0] === '--package-only';
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Releases require Windows x64.');
  const releaseLock = await acquireReleaseLock(root);
  try {
    if (git('status','--porcelain')) throw new Error('Commit and push Morsbot changes before releasing.');
    if (![ `https://github.com/${repository}.git`, `https://github.com/${repository}`, `git@github.com:${repository}.git` ].includes(git('remote','get-url','origin'))) throw new Error('Unexpected origin.');
    const revision = git('rev-parse','HEAD');
    if (JSON.parse(gh('api',`repos/${repository}/commits/${revision}`)).sha !== revision) throw new Error('Push source before releasing.');
    const previous = await latestLocalRelease(root);
    let directory = previous?.directory, manifest = previous?.manifest;
    // Resume a verified draft even when only the publisher and its tests were fixed.
    const draft = manifest && /^[a-f0-9]{40}$/.test(manifest.sourceRevision) &&
      inventory('releases').find(r => r.draft && r.tag_name === `v${manifest.version}` && r.target_commitish === manifest.sourceRevision);
    const resume = draft && !git('diff','--name-only',manifest.sourceRevision,revision,'--','.',':(exclude)scripts/release.mjs',':(exclude)test/release.test.mjs');
    if (resume) console.log(`Resuming verified Morsbot build v${manifest.version} from ${directory}.`);
    if (args[0] !== '--publish-only' && !resume) {
      const pkg = JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
      const queue=packageOnly && process.env.PULCHRA_DRAFT_QUEUE
        ? await import(pathToFileURL(process.env.PULCHRA_DRAFT_QUEUE)) : null;
      const version = await nextBuildVersion(root,[pkg.version, ...git('tag','--list','v*').split(/\r?\n/), ...(previous ? [previous.manifest.version] : []),
        ...inventory('releases').filter(r=>!queue?.resumable(r,revision)).map(r => r.tag_name), ...inventory('tags').map(t => t.name)]);
      console.log('Building release v' + version);
      directory = distDirectory(root,version);
      const manifestPath = path.join(directory,'release.json');
      const npm = process.env.npm_execpath;
      if (!npm) throw new Error('Use npm run release.');
      const env={MORSBOT_PACKAGE_VERSION:version,MORSBOT_DEFER_CLEANUP:'1',
        MORSBOT_TEST_EXE:path.join(directory,'win-unpacked','Morsbot.exe')};
      const staging=queue && morsbotDraft(queue,directory,version,revision);
      const cache=queue && process.env.PULCHRA_CHECKPOINTS
        ? (await import(process.env.PULCHRA_CHECKPOINTS)).checkpoints('morsbot',version) : null;
      const step=cache?.run ?? ((name,work)=>work());
      let failed=false;
      function stop(){
        if(failed)return;
        failed=true;
        console.log('Release check failed. Cancelling draft uploads and waiting for active checks to exit.');
        staging?.cancel();
      }
      async function work(worker,name,command,args){
        if(failed)return;
        console.log(worker+' starting '+name);
        const platform={'Windows installer':'Windows','package:mac':'macOS','Linux package':'Linux'}[name];
        const files=platform ? platformFiles(version,platform).map(file=>path.join(directory,file)) : [];
        if(platform==='Windows')files.push(path.join(directory,'win-unpacked'));
        try {
          const dependency=platform==='Linux' || name==='test:desktop-model' ||
            name==='test:desktop-installer' || name==='test:desktop-updates' ? env.MORSBOT_WINDOWS_DIGEST : undefined;
          const digest=await step(name,()=>child(command,args,env,name),files,platform?'product':'test',dependency);
          if(platform==='Windows' && digest)env.MORSBOT_WINDOWS_DIGEST=digest;
        }
        catch(error){stop();throw error;}
        console.log(worker+' completed '+name);
        if(platform)staging?.add(platform);
      }
      const task = name => work(name==='package:mac'?'Mac':'Local',name,process.execPath,[npm,'run',name]);
      await step('Compile Morsbot',()=>child(process.execPath,['scripts/build.mjs'],env),['.build'],'product');
      await task('test:release');
      await desktopEditorChecks(task);
      // Build in our isolated snapshot while the frontend still has the GUI.
      const buildWindows=()=>work('Local','Windows installer',process.execPath,['scripts/package-desktop.mjs','--windows-release']);
      try {
        if(waitForFrontend){
          await buildWindows();
          console.log('Waiting for frontend packaging');
          if(await text(process.stdin)!=='ready')throw Error('Frontend preparation stopped. Cancelling Morsbot packaging.');
        }
        await parallel([
          ()=>task('package:mac'),
          async()=>{
            if(!waitForFrontend)await buildWindows();
            await task('test:desktop-model');
            await parallel([
              // The installer compares the whole Morsbot registry before/after.
              async()=>{await task('test:desktop-installer');await task('test:desktop-updates');},
              // Linux reads the completed Windows payload and writes separate assets.
              ()=>work('Docker','Linux package','python',['-B','../packaging/linux-desktop/package.py','morsbot',version,directory]),
              ()=>child(process.execPath,['scripts/test-live-commands.mjs','--release'],env,undefined,{onFailure:stop})
                .catch(error=>{stop();throw error;}),
            ]);
          },
        ]);
      } finally {await staging?.finish();}
      if(failed)throw Error('Release checks failed. Draft publication cancelled.');
      // The central invite and module fixtures above exercise removal, live controls and profile changes.
      if (git('rev-parse','HEAD') !== revision || git('status','--porcelain')) throw new Error('Source changed during packaging.');
      const assets = await describeAssets(directory,releaseAssets(version));
      manifest = {repository,version,sourceRevision:revision,assets};
      await writeFile(manifestPath,JSON.stringify(manifest,null,2)+'\n');
      const sums = [...assets,...await describeAssets(directory,['release.json'])];
      await writeFile(path.join(directory,'SHA256SUMS'),sums.map(a => `${a.sha256}  ${a.name}\n`).join(''));
      await cleanDist(root,version,{preserveRelease:true});
    }
    if (!manifest || (!resume && manifest.sourceRevision !== revision)) throw new Error('No verified build for current source. Run npm run release.');
    for(const platform of ['Windows','macOS','Linux'])await verifyPlatform(directory,manifest.version,platform);
    if (packageOnly) console.log(`Verified Morsbot build saved in ${directory}. Publish later with npm run publish.`);
    else await publishBuild(directory,manifest);
  } finally {await releaseLock();}
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {console.error(error.message); process.exitCode=1;});
}
