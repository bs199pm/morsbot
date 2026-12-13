import assert from 'node:assert/strict';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {readFile, writeFile} from 'node:fs/promises';
import {_electron} from 'playwright-core';
import {hostFilePins} from '@pulchra/standard-library/host-files';

const [app, version] = process.argv.slice(2);
const resources = path.join(app,'Contents/Resources/app');
for(const [name,pin] of Object.entries(hostFilePins('darwin-arm64'))) {
  assert.equal(createHash('sha256').update(await readFile(path.join(resources,'bin',name))).digest('hex'),pin);
}
const {prepareCommunityBanner}=await import(pathToFileURL(path.join(resources,'desktop/community-banner.mjs')));
const image=await readFile(path.join(resources,'assets/avatar.jpg'));
const banner=Buffer.from(await prepareCommunityBanner(image.toString('base64')),'base64');
assert.equal(banner.subarray(1,4).toString(),'PNG');
const config=path.resolve('test-host.json');
const binary=path.join(resources,'bin/pulchra-host-v2');
await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.resolve('test-vault'),local_token_stdin:true}));
const {startBotHost}=await import(pathToFileURL(path.join(resources,'desktop/central-account.mjs')));
const host=await startBotHost({binary,config});
try {assert.equal((await host.client.account.session()).phase,'locked');}
finally {await host.stop();}
let accountDigest;
for(let launch=0;launch<2;launch++) {
  const desktop=await _electron.launch({executablePath:path.join(app,'Contents/MacOS/Morsbot'),
    args:[],env:{...process.env,MORSBOT_DISABLE_UPDATES:'1',MORSBOT_DESKTOP_DATA_ROOT:path.resolve('test-profile')}});
  try {
    const window=await desktop.firstWindow();
    await window.waitForFunction(() => typeof window.morsbot?.state === 'function');
    assert.ok(await window.evaluate(()=>window.morsbot.state()));
    const digest=await desktop.evaluate(async ({app},{binary,config})=>{
      app.commandLine.removeSwitch('use-mock-keychain');
      const require=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/package.json');
      const {botLaunchSettings}=require('./desktop/central-launch.mjs');
      const {account}=await botLaunchSettings({binary,config,directory:app.getPath('userData')});
      return require('node:crypto').createHash('sha256').update(JSON.stringify(account)).digest('hex');
    },{binary,config});
    if(launch) assert.equal(digest,accountDigest);
    accountDigest=digest;
    assert.equal(await desktop.evaluate(({app})=>app.getVersion()),version);
  } finally {await desktop.close();}
}
