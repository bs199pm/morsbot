import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,truncate} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {acquireReleaseLock} from '../scripts/release-lock.mjs';
import {repository,nextVersion,nextBuildVersion,expiredReleases,describeAssets,publishBuild} from '../scripts/release.mjs';

test('release lock rejects concurrent owners and recovers after forced termination',
  {skip:process.platform !== 'win32', timeout:15000}, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(),'morsbot-release-lock-'));
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child,'exit'); child.kill(); await exited;
    }
    await rm(directory,{recursive:true,force:true});
  });
  // Files left by the old implementation do not own the new kernel lock.
  await writeFile(path.join(directory,'.morsbot-release.lock'),'');
  const moduleUrl = new URL('../scripts/release-lock.mjs',import.meta.url).href;
  child = spawn(process.execPath,['--input-type=module','-e',
    `import {acquireReleaseLock} from ${JSON.stringify(moduleUrl)};
     await acquireReleaseLock(process.argv[1]); process.stdout.write('locked');`, directory],
    {windowsHide:true,stdio:['ignore','pipe','pipe']});
  const ready = await Promise.race([
    once(child.stdout,'data').then(([data]) => data.toString()),
    once(child,'exit').then(([code]) => {throw new Error(`Lock owner exited early (${code})`);}),
  ]);
  assert.equal(ready,'locked');
  await assert.rejects(acquireReleaseLock(directory),/already running/);
  const exited = once(child,'exit'); child.kill(); await exited;
  const release = await acquireReleaseLock(directory);
  await assert.rejects(acquireReleaseLock(directory),/already running/);
  await release();
  const releaseAgain = await acquireReleaseLock(directory);
  await releaseAgain();
});

test('versions advance beyond package, completed build, remote releases and tags',()=>{
  assert.equal(nextVersion(['0.1.11','v0.1.15','0.1.17','unrelated','v0.1.99-beta']),'0.1.18');
});
test('online and offline builds advance past local installers without release manifests and failed builds',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'morsbot-version-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const baseline=['0.1.11','v0.1.29'];
  assert.equal(await nextBuildVersion(root,baseline),'0.1.30');
  await mkdir(path.join(root,'dist','v0.1.87'),{recursive:true});
  await writeFile(path.join(root,'dist','v0.1.87','Morsbot-0.1.87-Windows-x64-Setup.exe'),'offline installer');
  await mkdir(path.join(root,'dist','v0.1.30'));
  assert.equal(await nextBuildVersion(root,baseline),'0.1.88');
  await mkdir(path.join(root,'dist','v0.1.88'));
  assert.equal(await nextBuildVersion(root,baseline),'0.1.89');
  await mkdir(path.join(root,'.package-work','output-0.1.92'),{recursive:true});
  assert.equal(await nextBuildVersion(root,baseline),'0.1.93');
  assert.equal(await nextBuildVersion(root,[...baseline,'v0.1.99']),'0.1.100');
});
const row = n => ({id:n,tag_name:`v0.1.${n}`,draft:false,prerelease:false});
test('retention keeps five stable versions and preserves drafts, prereleases, unrelated releases',()=>{
  assert.deepEqual(expiredReleases([1,2,3,4,5,6,7].map(row).concat([
    {...row(8),draft:true},{...row(9),prerelease:true},{...row(10),tag_name:'special'}]),'v0.1.7').map(r=>r.id),[2,1]);
  assert.throws(()=>expiredReleases([row(1)],'v0.1.2'),/missing/);
});
async function fixture(t) {
  const directory=await mkdtemp(path.join(os.tmpdir(),'morsbot-release-'));
  t.after(async()=>{assert.match(path.basename(directory),/^morsbot-release-/);await rm(directory,{recursive:true,force:true});});
  const names=['Morsbot-0.1.7-Windows-x64-Setup.exe','Morsbot-0.1.7-Windows-x64-Setup.exe.blockmap','latest.yml'];
  for(const name of names) await writeFile(path.join(directory,name),name);
  const manifest={repository,version:'0.1.7',sourceRevision:'a'.repeat(40),assets:await describeAssets(directory,names)};
  await writeFile(path.join(directory,'release.json'),JSON.stringify(manifest));
  const all=[...manifest.assets,...await describeAssets(directory,['release.json'])];
  await writeFile(path.join(directory,'SHA256SUMS'),all.map(a=>`${a.sha256}  ${a.name}\n`).join(''));
  all.push(...await describeAssets(directory,['SHA256SUMS']));
  const releases=[1,2,3,4,5,6].map(row), calls=[];
  let uploaded=[];
  const github={pause:async()=>{},inventory(endpoint){
    return endpoint==='releases'?releases:endpoint==='tags'?[]:uploaded;
  },gh(...args){
    calls.push(args);
    if(args[0]==='api') return JSON.stringify({sha:manifest.sourceRevision});
    if(args[1]==='create') releases.push({...row(7),draft:true,target_commitish:manifest.sourceRevision});
    if(args[1]==='upload') uploaded=all.map(a=>({name:a.name,digest:`sha256:${a.sha256}`}));
    if(args[1]==='edit') releases.at(-1).draft=false;
  }};
  return {directory,manifest,github,calls,releases,all,setUploaded:value=>{uploaded=value;}};
}
test('complete release uploads Setup and checksums before publishing and pruning',async t=>{
  const f=await fixture(t);await publishBuild(f.directory,f.manifest,f.github);
  const upload=f.calls.find(c=>c[1]==='upload');
  for(const a of f.all) assert.ok(upload.includes(path.join(f.directory,a.name)));
  assert.ok(f.calls.findIndex(c=>c[1]==='edit')<f.calls.findIndex(c=>c[1]==='delete'));
  assert.deepEqual(f.calls.filter(c=>c[1]==='delete').map(c=>c[2]),['v0.1.2','v0.1.1']);
});
test('missing local installer prevents all GitHub mutations',async t=>{
  const f=await fixture(t);await rm(path.join(f.directory,f.manifest.assets[0].name));
  await assert.rejects(publishBuild(f.directory,f.manifest,f.github));assert.equal(f.calls.length,0);
});
test('missing update metadata prevents publishing an unusable automatic update',async t=>{
  const f=await fixture(t);await rm(path.join(f.directory,'latest.yml'));
  await assert.rejects(publishBuild(f.directory,f.manifest,f.github));
  assert.equal(f.calls.length,0);
});
test('failed upload leaves draft and older releases intact; publish can resume',async t=>{
  const f=await fixture(t), original=f.github.gh;
  f.github.gh=(...args)=>{if(args[1]==='upload') throw new Error('upload interrupted');return original(...args);};
  await assert.rejects(publishBuild(f.directory,f.manifest,f.github),/interrupted/);
  assert.ok(f.releases.at(-1).draft);assert.ok(!f.calls.some(c=>c[1]==='delete'));
  f.github.gh=original;await publishBuild(f.directory,f.manifest,f.github);
  assert.equal(f.calls.filter(c=>c[1]==='create').length,1);
});
test('incorrect uploaded digest prevents publication and retention',async t=>{
  const f=await fixture(t), original=f.github.gh;
  f.github.gh=(...args)=>{const result=original(...args);if(args[1]==='upload')f.setUploaded(f.all.map(a=>({name:a.name,digest:'sha256:bad'})));return result;};
  await assert.rejects(publishBuild(f.directory,f.manifest,f.github),/verification failed/);
  assert.ok(!f.calls.some(c=>['edit','delete'].includes(c[1])));
});
test('oversized GitHub assets are rejected before upload',async t=>{
  const f=await fixture(t), name=f.manifest.assets[0].name;
  await truncate(path.join(f.directory,name),2**31);
  await assert.rejects(describeAssets(f.directory,[name]),/oversized/);
});
test('an existing tag for different source is rejected before creating a release',async t=>{
  const f=await fixture(t), inventory=f.github.inventory;
  f.github.inventory=endpoint=>endpoint==='tags'?[{name:'v0.1.7'}]:inventory(endpoint);
  f.github.gh=(...args)=>{f.calls.push(args);return JSON.stringify({sha:'b'.repeat(40)});};
  await assert.rejects(publishBuild(f.directory,f.manifest,f.github),/tag differs/);
  assert.ok(f.calls.every(c=>c[0]==='api'));
});


test('version folders select the newest completed release and ignore unfinished builds',async t=>{
  const {distDirectory,latestLocalRelease}=await import('../scripts/dist-directory.mjs');
  const root=await mkdtemp(path.join(os.tmpdir(),'morsbot-release-layout-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const version of ['0.1.9','0.1.10','0.1.11']) await mkdir(distDirectory(root,version),{recursive:true});
  for(const version of ['0.1.9','0.1.10']) await writeFile(path.join(distDirectory(root,version),'release.json'),JSON.stringify({version}));
  await writeFile(path.join(root,'dist','release.json'),JSON.stringify({version:'0.1.8'}));
  const latest=await latestLocalRelease(root);
  assert.equal(latest.directory,path.join(root,'dist','v0.1.10'));
  assert.equal(latest.manifest.version,'0.1.10');
  assert.throws(()=>distDirectory(root,'../escape'),/Invalid/);
});
