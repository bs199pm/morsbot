import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopPackageConfig} from '../scripts/desktop-package-config.mjs';
import {startAutomaticUpdates,saveUpdateResume,consumeUpdateResume} from '../desktop/auto-update.mjs';
import {EventEmitter} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

test('packaged Morsbot discovers stable updates in the new public repository', () => {
  const config=desktopPackageConfig(process.cwd(),'output');
  assert.deepEqual(config.publish,{provider:'github',owner:'bs199pm',repo:'morsbot',releaseType:'release'});
});

test('download is verified before workers stop, followed by silent installation and relaunch',async t=>{
  const calls=[];
  const updater=new EventEmitter();
  updater.checkForUpdates=async()=>({isUpdateAvailable:true});
  updater.downloadUpdate=async()=>{calls.push('download');};
  updater.quitAndInstall=(silent,relaunch)=>{assert.equal(silent,true);assert.equal(relaunch,true);calls.push('install');};
  const errors=[];
  const updates=startAutomaticUpdates({updater,prepareInstall:async()=>{calls.push('stop workers');},onError:e=>errors.push(e)});
  t.after(()=>updates.stop());
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,['download','stop workers','install']);
  assert.deepEqual(errors,[]);
  assert.equal(updater.allowPrerelease,false);
  assert.equal(updater.allowDowngrade,false);
  assert.equal(updater.autoInstallOnAppQuit,false);
});

test('failed downloads leave workers running and a later check retries',async t=>{
  const updater=new EventEmitter(),errors=[];let attempts=0,stops=0,installs=0;
  updater.checkForUpdates=async()=>({isUpdateAvailable:true});
  updater.downloadUpdate=async()=>{if(++attempts===1)throw Error('checksum mismatch');};
  updater.quitAndInstall=()=>installs++;
  const updates=startAutomaticUpdates({updater,prepareInstall:async()=>{stops++;},onError:e=>errors.push(e.message)});
  t.after(()=>updates.stop());
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(stops,0);assert.equal(installs,0);
  assert.deepEqual(errors,['checksum mismatch']);
  await updates.check();assert.equal(installs,1);
});

test('worker shutdown failure prevents installation',async t=>{
  const updater=new EventEmitter(),errors=[];let installs=0;
  updater.checkForUpdates=async()=>({isUpdateAvailable:true});
  updater.downloadUpdate=async()=>{};updater.quitAndInstall=()=>installs++;
  const updates=startAutomaticUpdates({updater,prepareInstall:async()=>{throw Error('worker still running');},onError:e=>errors.push(e.message)});
  t.after(()=>updates.stop());
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(installs,0);assert.deepEqual(errors,['worker still running']);
});

test('manual exit during download prevents a late install and overlapping checks',async()=>{
  const updater=new EventEmitter();let finish,checks=0,installs=0;
  updater.checkForUpdates=async()=>{checks++;return {isUpdateAvailable:true};};
  updater.downloadUpdate=()=>new Promise(resolve=>{finish=resolve;});
  updater.quitAndInstall=()=>installs++;
  const updates=startAutomaticUpdates({updater,prepareInstall:async()=>{},onError:()=>{}});
  await new Promise(resolve=>setImmediate(resolve));
  await updates.check();assert.equal(checks,1);
  updates.stop();finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(installs,0);
});

test('running-bot resume survives restart and is consumed only once',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'morsbot-update-test-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  assert.equal(await consumeUpdateResume(directory),false);
  await saveUpdateResume(directory,true);
  assert.equal(await consumeUpdateResume(directory),true);
  assert.equal(await consumeUpdateResume(directory),false);
  await saveUpdateResume(directory,true);await saveUpdateResume(directory,false);
  assert.equal(await consumeUpdateResume(directory),false);
});
