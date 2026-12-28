import {distDirectory} from './dist-directory.mjs';
import {desktopPackageConfig} from './desktop-package-config.mjs';
import {cleanDist} from './clean-dist.mjs';
import {prepareAI} from './prepare-ai.mjs';
import {cp, mkdir, readFile, writeFile, mkdtemp, access, rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {build, Platform, Arch} from 'electron-builder';
import {hostFilePins, stageHostFiles} from '@pulchra/standard-library/host-files';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
manifest.version = process.env.MORSBOT_PACKAGE_VERSION ?? manifest.version;
const output = distDirectory(root, manifest.version);
const mac = process.platform === 'darwin';
const platform = mac ? Platform.MAC : Platform.WINDOWS, arch = mac ? Arch.arm64 : Arch.x64;
const hostTarget = `${platform.nodeName}-${Arch[arch]}`;
const binary = process.env.PULCHRA_V2_BINARY ?? path.join(root,'bin',Object.keys(hostFilePins(hostTarget))[0]);
// release.mjs has already compiled and tested this snapshot and schedules Linux separately.
const windowsRelease = !mac && process.argv.includes('--windows-release');
if(!windowsRelease){
  const compiler = spawn(process.execPath, [path.join(root, 'scripts/build.mjs')], {cwd:root, stdio:'inherit', windowsHide:true});
  if((await once(compiler, 'exit'))[0] !== 0) throw new Error('Morsbot compilation failed.');
}
await mkdir(path.join(root, '.package-work'), {recursive:true});
const stage = await mkdtemp(path.join(root, '.package-work/app-'));
await stageHostFiles(hostTarget,binary,path.join(stage,'bin'));
if(!mac) {
  const mediaTools=process.env.PULCHRA_MEDIA_TOOLS ?? path.join(path.dirname(binary),'media-tools');
  const {source,licenseSha256}=JSON.parse(await readFile(new URL('./desktop-media-tools.json',import.meta.url),'utf8'));
  const provenance=JSON.parse(await readFile(path.join(mediaTools,'SOURCE.json'),'utf8'));
  if(Object.keys(source).length!==Object.keys(provenance).length || Object.entries(source).some(([key,value])=>provenance[key]!==value))
    throw Error('Unexpected host media tool provenance.');
  const toolsOutput=path.join(stage,'bin','media-tools');
  await mkdir(toolsOutput);
  for(const [name,expected] of Object.entries({'ffmpeg.exe':source.ffmpegSha256,'ffprobe.exe':source.ffprobeSha256,'LICENSE.txt':licenseSha256})){
    const bytes=await readFile(path.join(mediaTools,name));
    if(createHash('sha256').update(bytes).digest('hex')!==expected) throw Error('Unexpected host media tool digest for '+name);
    await writeFile(path.join(toolsOutput,name),bytes);
  }
  await cp(path.join(mediaTools,'SOURCE.json'),path.join(toolsOutput,'SOURCE.json'));
  const aiBundle = await prepareAI();
  await mkdir(path.join(stage,'ai/desktop'),{recursive:true});
  for(const name of ['runtime','installed.json']) await cp(path.join(aiBundle,name),path.join(stage,'ai/desktop',name),{recursive:true,filter:source=>!source.toLowerCase().endsWith('.gguf')});
}
// An explicit allowlist keeps all developer accounts, invites, local models and
// personal module configuration out of distributable installers.
// Intermediate code is separate from dist, which holds distributable output.
const retiredWorkers=new Set(['desktop/worker.mjs','desktop/bot.mjs','desktop/telemetry.mjs','desktop/modules-runtime.mjs'].map(file=>path.join(root,file)));
for(const name of ['desktop', '.build/commands.js', '.build/modules', 'assets']) {
  await cp(path.join(root, name), path.join(stage, name), {recursive:true,
    filter:source => !retiredWorkers.has(source) && !/\.(?:test|acceptance)\.[cm]?js$/.test(source)});
}

for(const [dir, name] of [['community-builder','setup'], ['roles','reaction_roles'], ['morsreply','ai']]) {
  await mkdir(path.join(stage, 'modules', dir), {recursive:true});
  await cp(path.join(root, 'modules', dir, `${name}.example.json`), path.join(stage, 'modules', dir, `${name}.example.json`));
}
const copied = new Set();
const versions = {};
async function dependency(name, from = root) {
  let source, cursor = from;
  for(;;) {
    const candidate = path.join(cursor, 'node_modules', name);
    try {await access(path.join(candidate, 'package.json')); source = candidate; break;}
    catch(error) {if(error.code !== 'ENOENT') throw error;}
    if(cursor === root || path.dirname(cursor) === cursor) throw new Error(`Missing standalone dependency: ${name}`);
    cursor = path.dirname(cursor);
  }
  const pkg = JSON.parse(await readFile(path.join(source, 'package.json'), 'utf8'));
  versions[name] = pkg.version;
  if(copied.has(name)) return;
  copied.add(name);
  await cp(source, path.join(stage, 'node_modules', name), {recursive:true, dereference:true,
    filter:file => !file.slice(source.length + 1).split(path.sep).includes('node_modules')});
  for(const child of Object.keys(pkg.dependencies ?? {})) await dependency(child, source);
  for(const child of Object.keys(pkg.optionalDependencies ?? {})) {
    if(child.startsWith('@esbuild/') && child !== '@esbuild/'+hostTarget) continue;
    await dependency(child, source);
  }
}
for(const name of Object.keys(manifest.dependencies)) await dependency(name);
await writeFile(path.join(stage, 'package.json'), JSON.stringify({name:'morsbot-desktop', version:manifest.version,
  description:'Morsbot community control panel', author:'Morsbot', private:true, type:'module', main:'desktop/main.mjs',
  dependencies:Object.fromEntries(Object.keys(manifest.dependencies).map(name => [name, versions[name]]))}));
await build({projectDir:stage, targets:platform.createTarget(process.argv.includes('--dir') ? 'dir' : 'nsis', arch), publish:'never', config:desktopPackageConfig(root, output)});
if(!mac && !process.argv.includes('--dir')){
  if(!windowsRelease)execFileSync('python',['-B','../packaging/linux-desktop/package.py','morsbot',manifest.version,output],{cwd:root,stdio:'inherit'});
  execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/sign-macos.ps1'),
    '-Version',manifest.version,'-Zip',path.join(output,`Morsbot-${manifest.version}-Windows-x64-Setup.exe`),
    '-Feed',path.join(output,'latest.yml')],{stdio:'inherit',windowsHide:true});
}
console.log(`Standalone Morsbot output: ${output}`);
if(!mac && !process.argv.includes('--dir') && process.env.MORSBOT_DEFER_CLEANUP!=='1') {
  const removed=await cleanDist(root,manifest.version);
  console.log(`Removed ${removed.length} superseded build files.`);
}
if(path.dirname(stage) !== path.join(root, '.package-work') || !path.basename(stage).startsWith('app-')) throw new Error('Unexpected staging directory.');
await rm(stage, {recursive:true, force:true});
