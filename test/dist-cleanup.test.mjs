import test from 'node:test';
import assert from 'node:assert/strict';
import fs, {mkdtemp,mkdir,writeFile,readdir,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {cleanDist} from '../scripts/clean-dist.mjs';

async function fixture(t) {
  const root=await mkdtemp(path.join(tmpdir(),'morsbot-dist-cleanup-')),dist=path.join(root,'dist','v0.1.12');
  t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(dist,{recursive:true});
  const current='Morsbot-0.1.12-Windows-x64-Setup.exe',old='Morsbot-0.1.11-Windows-x64-Setup.exe';
  const volumes=['Morsbot-AI-aaaaaaaaaaaaaaaa.7z.001','Morsbot-AI-aaaaaaaaaaaaaaaa.7z.002'];
  for(const name of [current,current+'.blockmap','latest.yml',old,old+'.blockmap',...volumes,'Morsbot-AI-bbbbbbbbbbbbbbbb.7z.001','release.json','SHA256SUMS','notes.txt'])await writeFile(path.join(dist,name),'fixture');
  await mkdir(path.join(dist,'win-unpacked'));
  await mkdir(path.join(root,'dist','v0.1.11'));
  await writeFile(path.join(root,'dist','v0.1.11',old),'previous release');
  for(const name of [old,...volumes,'release.json','SHA256SUMS','builder-debug.yml','builder-effective-config.yaml']) await writeFile(path.join(root,'dist',name),'legacy output');
  await mkdir(path.join(root,'dist','win-unpacked'));
  await writeFile(path.join(root,'dist','win-unpacked','old.exe'),'legacy app');
  await mkdir(path.join(root,'dist','models'));
  await writeFile(path.join(root,'dist','models','personal.gguf'),'user model');
  return {root,dist,current,old,volumes};
}
test('successful release keeps current installer, release metadata',async t=>{
  const f=await fixture(t);await cleanDist(f.root,'0.1.12',{preserveRelease:true});
  assert.deepEqual((await readdir(path.join(f.root,'dist'))).sort(),['models','v0.1.12']);
  assert.deepEqual(await readdir(path.join(f.root,'dist','models')),['personal.gguf']);
  assert.deepEqual((await readdir(f.dist)).sort(),[f.current,f.current+'.blockmap','latest.yml','release.json','SHA256SUMS','notes.txt','win-unpacked'].sort());
});
test('standalone packaging invalidates prior release metadata',async t=>{
  const f=await fixture(t);await cleanDist(f.root,'0.1.12');
  const names=await readdir(f.dist);assert.ok(!names.includes('release.json'));assert.ok(!names.includes('SHA256SUMS'));
});
test('missing current installer leaves all old output untouched',async t=>{
  const f=await fixture(t);await rm(path.join(f.dist,f.current));const before=await readdir(f.dist);
  await assert.rejects(cleanDist(f.root,'0.1.12'));assert.deepEqual(await readdir(f.dist),before);
});
test('unexpected directory matching an artifact aborts cleanup before deletion',async t=>{
  const f=await fixture(t);await mkdir(path.join(f.dist,'Morsbot-AI-cccccccccccccccc.7z.001'));const before=await readdir(f.dist);
  await assert.rejects(cleanDist(f.root,'0.1.12'),/non-file/);assert.deepEqual(await readdir(f.dist),before);
});


test('packaging an older version preserves newer output',async t=>{
  const f=await fixture(t), newer=path.join(f.root,'dist','v0.1.13');
  await mkdir(newer);await writeFile(path.join(newer,'pending.exe'),'newer build');
  await cleanDist(f.root,'0.1.12');
  assert.deepEqual(await readdir(newer),['pending.exe']);
});

test('a junction inside old output aborts all cleanup and preserves its target',async t=>{
  const f=await fixture(t), target=path.join(f.root,'outside-dist');
  await mkdir(target);await writeFile(path.join(target,'keep.txt'),'keep');
  await symlink(target,path.join(f.root,'dist','v0.1.11','redirect'),'junction');
  const before=await readdir(path.join(f.root,'dist')), current=await readdir(f.dist);
  await assert.rejects(cleanDist(f.root,'0.1.12'),/redirected/);
  assert.deepEqual(await readdir(path.join(f.root,'dist')),before);
  assert.deepEqual(await readdir(f.dist),current);
  assert.deepEqual(await readdir(target),['keep.txt']);
});

for(const code of ['EPERM','EACCES','EBUSY','ENOTEMPTY']) {
  test(`locked old output (${code}) preserves the verified release and cleans other output`,async t=>{
    const f=await fixture(t), locked=path.join(f.root,'dist','v0.1.11');
    const remove=fs.rm, warnings=[];
    const mock=t.mock.method(fs,'rm',async(file,options)=>{
      if(file===locked){
        assert.equal(options.maxRetries,3);assert.equal(options.retryDelay,200);
        throw Object.assign(new Error('locked'),{code});
      }
      return remove(file,options);
    });
    const warning=t.mock.method(console,'warn',message=>warnings.push(message));
    let removed;
    try {removed=await cleanDist(f.root,'0.1.12',{preserveRelease:true});}
    finally {mock.mock.restore();warning.mock.restore();}
    assert.equal(warnings.length,1);assert.match(warnings[0],/Cleanup deferred.*v0.1.11/);
    assert.ok(!removed.includes('v0.1.11'));
    assert.ok(removed.includes('win-unpacked'));
    assert.deepEqual((await readdir(path.join(f.root,'dist'))).sort(),['models','v0.1.11','v0.1.12']);
    for(const name of [f.current,'release.json','SHA256SUMS'])assert.ok((await readdir(f.dist)).includes(name));
  });
}

test('cleanup still rejects unrelated errors and locked current release metadata',async t=>{
  const f=await fixture(t), remove=fs.rm;
  for(const [file,code] of [[path.join(f.dist,'release.json'),'EPERM'],[path.join(f.root,'dist','v0.1.11'),'EIO']]) {
    const mock=t.mock.method(fs,'rm',async(target,options)=>{
      if(target===file)throw Object.assign(new Error('blocked'),{code});
      return remove(target,options);
    });
    try {await assert.rejects(cleanDist(f.root,'0.1.12'),error=>error.code===code);}
    finally {mock.mock.restore();}
  }
});
