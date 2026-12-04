import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, readdir, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {LocalAI} from '../desktop/ai.mjs';
import {downloadFile} from '../scripts/ai-download.mjs';

test('build-time downloads verify size and SHA-256 before installing and remove corrupt partial data', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'morsbot-ai-')); t.after(() => rm(directory, {recursive:true, force:true}));
  const bytes = Buffer.from('test model bytes');
  const item = {url:'https://example.invalid/model', file:'model.gguf', size:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex')};
  await downloadFile(item, directory, new AbortController().signal, () => {}, async () => new Response(bytes));
  assert.deepEqual(await readFile(path.join(directory, 'model.gguf')), bytes);
  await assert.rejects(downloadFile({...item, file:'bad.gguf', sha256:'0'.repeat(64)}, directory, new AbortController().signal, () => {}, async () => new Response(bytes)), /verification failed/);
  assert.deepEqual(await readdir(directory), ['model.gguf']);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(downloadFile({...item, file:'cancelled.gguf'}, directory, abort.signal, () => {}, async () => new Response(bytes)));
  assert.deepEqual(await readdir(directory), ['model.gguf']);
});

test('a missing AI executable reports a startup failure and releases the process state', {timeout:5000}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'morsbot-ai-start-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  await mkdir(path.join(directory, 'ai/runtime'), {recursive:true});
  await writeFile(path.join(directory, 'ai/installed.json'), JSON.stringify({executable:'missing.exe'}));
  const ai = new LocalAI(path.join(directory,'ai'), path.join(directory, 'config'));
  const model=path.join(directory,'test.gguf');
  await writeFile(model,Buffer.concat([Buffer.from('GGUF'),Buffer.from([3,0,0,0]),Buffer.alloc(16)]));
  await ai.selectModel(model);
  await assert.rejects(ai.start(),/ENOENT/);
  assert.equal(ai.child, null); assert.equal(ai.starting, false);
});


test('failed hot swap restores the running model and saved selection',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'morsbot-model-swap-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const ai=new LocalAI(root,root), first=path.join(root,'first.gguf'), second=path.join(root,'second.gguf');
  const bytes=Buffer.concat([Buffer.from('GGUF'),Buffer.from([3,0,0,0]),Buffer.alloc(16)]);
  await writeFile(first,bytes);await writeFile(second,bytes);
  await ai.selectModel(first);
  ai.child={};const events=[];
  ai.stop=async()=>{events.push('stop');ai.child=null;};
  ai.start=async()=>{events.push(ai.modelPath);if(ai.modelPath===second) throw new Error('Insufficient GPU memory');ai.child={};ai.status='Running';};
  await assert.rejects(ai.selectModel(second),/Insufficient GPU memory/);
  assert.equal(ai.modelPath,first);assert.ok(ai.child);assert.equal(ai.switching,false);
  assert.equal(JSON.parse(await readFile(ai.selectionFile,'utf8')).modelPath,first);
  assert.deepEqual(events,['stop',second,'stop',first]);
});
