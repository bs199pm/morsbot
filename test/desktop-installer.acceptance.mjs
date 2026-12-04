import test from 'node:test';
import {_electron as electron} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdtemp, rm, access, readFile, cp, rename, mkdir, writeFile, readdir, realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {removeVaultCredentials} from '../desktop/vault-credentials.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build, Platform, Arch} from 'electron-builder';
import {distDirectory} from '../scripts/dist-directory.mjs';
import {desktopPackageConfig} from '../scripts/desktop-package-config.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const exec = promisify(execFile), root = fileURLToPath(new URL('../', import.meta.url));
test('Windows installer installs an isolated copy, passes UI acceptance, and uninstalls', {timeout:900000}, async t => {
  const identity = {appId:'org.pulchra.morsbot.installer-test', productName:'Morsbot Installer Test'};
  const registry = async () => (await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $locations = @(
      'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKCU:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
    )
    @(Get-ItemProperty $locations -ErrorAction SilentlyContinue | Where-Object DisplayName -Like 'Morsbot*' |
      Select-Object PSPath,DisplayName,InstallLocation,UninstallString | Sort-Object PSPath) | ConvertTo-Json -Compress
  `], {windowsHide:true, timeout:15000})).stdout.trim();
  const version = process.env.MORSBOT_PACKAGE_VERSION ?? JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
  const dist = distDirectory(root,version);
  const originalRegistry = await registry();
  assert.ok(!originalRegistry.includes(identity.productName), 'Remove the leftover installer-test installation before retrying.');
  // Electron utilities and the bot worker can exit/restart normally. Protect the
  // existing application roots, not every transient child sharing its exe name.
  const processes = async () => (await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; $apps=@(Get-CimInstance Win32_Process -Filter \"Name = 'Morsbot.exe'\"); $ids=@($apps.ProcessId); @($apps | Where-Object { $_.ParentProcessId -notin $ids }).ProcessId | ConvertTo-Json -Compress"],
    {windowsHide:true, timeout:15000})).stdout.trim();
  const originalProcesses = JSON.parse((await processes()) || '[]');
  await mkdir(path.join(root, '.package-work'), {recursive:true});
  const directory = await mkdtemp(path.join(root, '.package-work/installer-test-'));
  const target = path.join(directory, 'installed');
  const data = path.resolve(process.env.APPDATA, identity.productName);
  const packageName = 'morsbot-installer-test';
  const packageData = path.resolve(process.env.APPDATA, packageName);
  for (const folder of [data, packageData]) await assert.rejects(access(folder), {code:'ENOENT'}, 'Refuse existing test data.');
  let application;
  const absent = file => access(file).then(()=>false, error=>{if(error.code==='ENOENT') return true; throw error;});
  const uninstallCopy = async () => {
    await exec(path.join(target, `Uninstall ${identity.productName}.exe`), ['/S'], {windowsHide:true, timeout:120000});
    const deadline = Date.now()+120000;
    while(Date.now()<deadline) {
      if(await absent(path.join(target, identity.productName+'.exe')) && await registry()===originalRegistry) return;
      await delay(250);
    }
    throw Error('Isolated uninstaller did not finish.');
  };
  const launchState = async () => {
    const env = {...process.env, MORSBOT_DESKTOP_DATA_ROOT:data}; delete env.ELECTRON_RUN_AS_NODE;
    application = await electron.launch({executablePath:path.join(target,identity.productName+'.exe'),args:[],env});
    const page = await application.firstWindow();
    await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();
    const state = await page.evaluate(()=>window.morsbot.state());
    await application.close(); application=undefined;
    return state;
  };
  t.after(async () => {
    await application?.close();
    const uninstall = path.join(target, `Uninstall ${identity.productName}.exe`);
    try {await access(uninstall); await exec(uninstall, ['/S'], {windowsHide:true, timeout:120000});}
    catch(error) {if(error.code !== 'ENOENT') throw error;}
    // NSIS launches a temporary uninstaller and returns before it has finished.
    const deadline = Date.now()+120000;
    let afterRegistry, installed;
    do {
      afterRegistry = await registry();
      installed = await access(path.join(target, identity.productName+'.exe')).then(()=>true, error=>{
        if(['EPERM','EACCES','EBUSY'].includes(error.code)) return true;
        if(error.code !== 'ENOENT') throw error;
        return false;
      });
      if(afterRegistry === originalRegistry && !installed) break;
      await delay(250);
    } while(Date.now()<deadline);
    assert.equal(afterRegistry, originalRegistry, 'Installer test must restore the original Morsbot registry entries.');
    assert.equal(installed, false, 'The uninstaller must remove its installed executable.');
    const remaining = JSON.parse((await processes()) || '[]');
    for(const pid of [originalProcesses].flat()) assert.ok([remaining].flat().includes(pid), 'The installed Morsbot must stay running.');
    assert.equal(path.dirname(directory), path.join(root, '.package-work'));
    await rm(directory, {recursive:true, force:true, maxRetries:20, retryDelay:500});
    // Only these isolated, preflight-absent test folders belong to this test.
    for(const folder of [data,packageData]) {
      assert.equal(path.dirname(folder),path.resolve(process.env.APPDATA));
      assert.ok([identity.productName,packageName].includes(path.basename(folder)));
      await removeVaultCredentials(folder);
      await rm(folder,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  });
  // Keep the real application payload and NSIS options. Only installer identity,
  // executable filename and writable destinations differ from production.
  const payload = path.join(directory, 'payload'), output = path.join(directory, 'output');
  await cp(path.join(dist, 'win-unpacked'), payload, {recursive:true});
  await rename(path.join(payload, 'Morsbot.exe'), path.join(payload, identity.productName+'.exe'));
  await mkdir(output);
  const manifest = JSON.parse(await readFile(path.join(payload, 'resources/app/package.json'), 'utf8'));
  // NSIS also removes APP_PACKAGE_NAME data: never use production's package name here.
  manifest.name=packageName;
  await writeFile(path.join(payload,'resources/app/package.json'),JSON.stringify(manifest));
  await writeFile(path.join(payload,'resources/app-update.yml'),
    `provider: generic\nurl: http://127.0.0.1:9\nupdaterCacheDirName: ${packageName}-updater\n`);
  await build({projectDir:path.join(payload, 'resources/app'), prepackaged:payload,
    targets:Platform.WINDOWS.createTarget('nsis', Arch.x64), publish:'never',
    config:{...desktopPackageConfig(root, output, identity),
      publish:{provider:'generic',url:'http://127.0.0.1:9'}}});
  const installer = path.join(output, `${identity.productName}-${manifest.version}-Windows-x64-Setup.exe`);
  t.diagnostic('Installing the isolated package, including the inference runtime without a model.');
  await exec(installer, ['/S', `/D=${target}`], {windowsHide:true, timeout:300000});
  assert.ok((await registry()).includes(identity.productName), 'The isolated installer must register its own application.');
  const executable = path.join(target, identity.productName+'.exe'); await access(executable);
  const runtime = path.join(target, 'resources/app');
  await access(path.join(runtime,'ai/desktop/installed.json'));
  assert.ok(!(await readdir(runtime,{recursive:true})).some(name=>name.toLowerCase().endsWith('.gguf')), 'Installer must not bundle any model');
  await access(path.join(runtime, 'bin/pulchra-host-v2.exe'));
  await assert.rejects(access(path.join(runtime,'node_modules/@pulchra/standard-library/bin/pulchra-host.exe')),{code:'ENOENT'});
  await assert.rejects(access(path.join(runtime, '.env')), {code:'ENOENT'});
  await assert.rejects(access(path.join(runtime, '.morsbot')), {code:'ENOENT'});
  await assert.rejects(access(path.join(runtime, 'modules/community-builder/setup.json')), {code:'ENOENT'});
  for(const file of ['bot.mjs','desktop/worker.mjs','desktop/bot.mjs'])
    await assert.rejects(access(path.join(runtime,file)),{code:'ENOENT'});
  const childEnv = {...process.env, MORSBOT_TEST_EXE:executable};
  // A nested Node test runner must not inherit the parent's child-runner mode.
  delete childEnv.NODE_TEST_CONTEXT;
  const result = await exec(process.execPath, ['--test', '--test-reporter=spec', 'test/desktop.acceptance.mjs'], {
    cwd:root, env:childEnv, windowsHide:true, timeout:60000});
  assert.match(result.stdout, /tests 1/, 'The installed UI acceptance test must actually execute.');
  t.diagnostic(result.stdout);
  // Exercise the same AppData locations the real uninstaller knows about, not
  // the temporary data override used by the general UI test above.
  await mkdir(path.join(data,'account/central-v2/vault'),{recursive:true});
  const vaultTarget=createHash('sha256').update('pulchra:host-v2:vault:path:v1')
    .update(path.toNamespacedPath(await realpath(path.join(data,'account/central-v2/vault')))).digest('hex')+'.Pulchra.HostV2.Vault.v1';
  await exec('cmdkey.exe',['/generic:'+vaultTarget,'/user:installer-test','/pass:installer-test-sentinel'],{windowsHide:true});
  const hasVaultCredential=async()=>(await exec('cmdkey.exe',['/list'],{windowsHide:true})).stdout.includes('target='+vaultTarget);
  assert.equal(await hasVaultCredential(),true);
  await mkdir(path.join(data,'config'),{recursive:true});
  await mkdir(path.join(data,'music'),{recursive:true});
  await mkdir(packageData,{recursive:true});
  await writeFile(path.join(data,'preferences.json'),JSON.stringify({autoStart:false,communities:[{id:'ab'.repeat(32),name:'Uninstall sentinel'}]}));
  for(const file of ['account/central-v2/credential.dpapi','account/central-v2/vault/sentinel','config/sentinel','music/sentinel','saved-logs-sentinel'])
    await writeFile(path.join(data,file),'installer-test-owned');
  await writeFile(path.join(packageData,'cache-sentinel'),'installer-test-owned');
  assert.equal((await launchState()).communities[0].name,'Uninstall sentinel');
  t.diagnostic('Installing over the existing copy must preserve its data.');
  await exec(installer, ['/S', `/D=${target}`], {windowsHide:true, timeout:300000});
  await access(path.join(data,'account/central-v2/credential.dpapi'));
  assert.equal(await hasVaultCredential(),true,'An upgrade must preserve the Windows vault credential.');
  assert.equal((await launchState()).communities[0].name,'Uninstall sentinel');
  await uninstallCopy();
  assert.equal(await hasVaultCredential(),false,'Uninstall must remove the Windows vault credential.');
  assert.equal(await absent(data),true,'Uninstall must remove communities, credentials, vault, settings, logs, music and Electron data.');
  assert.equal(await absent(packageData),true,'Uninstall must remove package-name caches.');
  t.diagnostic('Reinstalling after full uninstall must start with no saved communities or account.');
  await exec(installer, ['/S', `/D=${target}`], {windowsHide:true, timeout:300000});
  assert.deepEqual((await launchState()).communities,[]);
  assert.equal(await absent(path.join(data,'account/central-v2/credential.dpapi')),true);

  if(process.env.MORSBOT_TEST_LIVE === '1') {
    const central=await exec(process.execPath,['--test','--test-concurrency=1','--test-reporter=spec','test/central-desktop-invite.acceptance.mjs','test/central-ping.acceptance.mjs','test/central-clear.acceptance.mjs'],{
      cwd:root,env:childEnv,windowsHide:true,timeout:360000});
    assert.match(central.stdout,/pass 3/);t.diagnostic(central.stdout);
    const live = await exec(process.execPath, ['--test', '--test-reporter=spec', 'test/desktop-live.acceptance.mjs'], {
      cwd:root, env:childEnv, windowsHide:true, timeout:180000});
    assert.match(live.stdout, /tests 1/, 'The installed live acceptance test must actually execute.');
    t.diagnostic(live.stdout);
  }
});
