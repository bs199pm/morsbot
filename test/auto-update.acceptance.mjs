import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,cp,rename,readFile,writeFile,access,rm,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createServer} from 'node:http';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build,Platform,Arch} from 'electron-builder';
import {desktopPackageConfig} from '../scripts/desktop-package-config.mjs';
import {latestLocalRelease} from '../scripts/dist-directory.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),exec=promisify(execFile);
const quote=value=>"'"+value.replaceAll("'","''")+"'";
async function ps(script) {
  return (await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:120000})).stdout.trim();
}
async function waitFor(description,work,timeout=120000) {
  const end=Date.now()+timeout;let last;
  while(Date.now()<end) {
    try {const result=await work();if(result)return result;} catch(error){last=error;}
    await delay(250);
  }
  throw Error(description+(last?': '+last.message:''));
}

test('installed Morsbot downloads a real update, relaunches and preserves data',{timeout:900000},async t=>{
  const identity={appId:'org.pulchra.morsbot.updater-test',productName:'Morsbot Updater Test'};
  const packageName='morsbot-updater-test';
  const data=path.join(process.env.APPDATA,identity.productName);
  const packageData=path.join(process.env.APPDATA,packageName);
  const cache=path.join(process.env.LOCALAPPDATA,packageName+'-updater');
  for(const folder of [data,packageData,cache])await assert.rejects(access(folder),{code:'ENOENT'},'Refuse existing fixture data');
  const previous=process.env.MORSBOT_TEST_EXE ?? path.join((await latestLocalRelease(root))?.directory??'', 'win-unpacked/Morsbot.exe');
  await access(previous);
  await mkdir(path.join(root,'.package-work'),{recursive:true});
  const directory=await mkdtemp(path.join(root,'.package-work/update-test-'));
  const payload=path.join(directory,'payload'),output=path.join(directory,'output'),target=path.join(directory,'installed');
  const executable=path.join(target,identity.productName+'.exe');
  const requests=[];
  const server=createServer(async(req,res)=>{
    const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1);
    if(path.basename(name)!==name||!['latest.yml',...['90.0.1','90.0.2'].flatMap(v=>[`${identity.productName}-${v}-Windows-x64-Setup.exe`,`${identity.productName}-${v}-Windows-x64-Setup.exe.blockmap`])].includes(name)){
      res.writeHead(404);res.end();return;
    }
    try {
      const file=path.join(output,name),info=await stat(file);requests.push(name);
      res.writeHead(200,{'Content-Length':info.size,'Content-Type':'application/octet-stream'});
      createReadStream(file).pipe(res);
    } catch {res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const running=()=>ps(`@(Get-Process -ErrorAction SilentlyContinue | Where-Object Path -eq ${quote(executable)}).Count`);
  t.after(async()=>{
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    try {
      await mkdir(data,{recursive:true});await writeFile(path.join(data,'test-stop'),'stop');
      await waitFor('Fixture app did not stop',async()=>Number(await running())===0,30000);
      const uninstall=path.join(target,'Uninstall '+identity.productName+'.exe');
      try {await access(uninstall);await exec(uninstall,['/S'],{windowsHide:true,timeout:120000});}
      catch(error){if(error.code!=='ENOENT')throw error;}
      await waitFor('Fixture uninstaller did not remove executable',()=>access(executable).then(()=>false,e=>{if(e.code==='ENOENT')return true;throw e;}));
    } finally {
      // These exact fixture destinations were checked absent before testing.
      for(const folder of [data,packageData,cache])await rm(folder,{recursive:true,force:true,maxRetries:10,retryDelay:250});
      assert.equal(path.dirname(directory),path.join(root,'.package-work'));
      await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:250});
    }
  });
  await cp(path.dirname(previous),payload,{recursive:true});
  await rename(path.join(payload,'Morsbot.exe'),path.join(payload,identity.productName+'.exe'));
  const runtime=path.join(payload,'resources/app');
  // Keep the real app/host/AI payload; update only the modified production entry
  // point, updater and dependencies. Fixture identity isolates all local state.
  let main=await readFile(path.join(root,'desktop/main.mjs'),'utf8');
  main=main.replace("path.join(app.getPath('appData'), 'Morsbot')",`path.join(app.getPath('appData'), '${identity.productName}')`);
  main=main.replace("  const resumeAfterUpdate=",`  await writeFile(path.join(directory,'test-boot.json'),JSON.stringify({version:app.getVersion(),pid:process.pid}));
  const testStop=setInterval(()=>{void import('node:fs/promises').then(fs=>fs.access(path.join(directory,'test-stop'))).then(()=>app.quit()).catch(()=>{});},250);testStop.unref();
  const resumeAfterUpdate=`);
  await writeFile(path.join(runtime,'desktop/main.mjs'),main);
  await cp(path.join(root,'desktop/auto-update.mjs'),path.join(runtime,'desktop/auto-update.mjs'));
  const copied=new Set();
  async function dependency(name,from=root) {
    if(copied.has(name))return;copied.add(name);
    let cursor=from,source;
    for(;;){const candidate=path.join(cursor,'node_modules',name);
      try{await access(path.join(candidate,'package.json'));source=candidate;break;}catch(error){if(error.code!=='ENOENT')throw error;}
      if(cursor===root||path.dirname(cursor)===cursor)throw Error('Missing dependency: '+name);cursor=path.dirname(cursor);
    }
    const pkg=JSON.parse(await readFile(path.join(source,'package.json'),'utf8'));
    await cp(source,path.join(runtime,'node_modules',name),{recursive:true,dereference:true,filter:file=>!file.slice(source.length+1).split(path.sep).includes('node_modules')});
    for(const child of Object.keys(pkg.dependencies??{}))await dependency(child,source);
  }
  await dependency('electron-updater');
  const manifest=JSON.parse(await readFile(path.join(runtime,'package.json'),'utf8'));manifest.name=packageName;
  manifest.dependencies['electron-updater']='6.8.11';
  const feed=`http://127.0.0.1:${server.address().port}`;
  // prepackaged skips electron-builder's afterPack hook, which normally writes
  // this file. Embed the isolated feed explicitly in both fixture installers.
  await writeFile(path.join(payload,'resources/app-update.yml'),
    `provider: generic\nurl: ${feed}\nupdaterCacheDirName: ${packageName}-updater\n`);
  for(const version of ['90.0.1','90.0.2']){
    t.diagnostic('Building real update fixture '+version);
    manifest.version=version;await writeFile(path.join(runtime,'package.json'),JSON.stringify(manifest));
    const compression=process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL;
    try {
      // Differential NSIS packaging overrides config.compression; use its
      // supported test-process override to avoid recompressing the AI runtime.
      process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL='0';
      await build({projectDir:runtime,prepackaged:payload,targets:Platform.WINDOWS.createTarget('nsis',Arch.x64),publish:'never',
        config:{...desktopPackageConfig(root,output,identity),compression:'store',publish:{provider:'generic',url:feed}}});
    } finally {
      if(compression===undefined)delete process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL;
      else process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL=compression;
    }
    await access(path.join(output,'latest.yml'));
  }
  t.diagnostic('Installing first version and seeding isolated saved state');
  await exec(path.join(output,identity.productName+'-90.0.1-Windows-x64-Setup.exe'),['/S',`/D=${target}`],{windowsHide:true,timeout:240000});
  await mkdir(path.join(data,'account'),{recursive:true});
  const preferences=JSON.stringify({autoStart:false,communities:[{id:'ab'.repeat(32),name:'Update sentinel'}]});
  await writeFile(path.join(data,'preferences.json'),preferences);
  await writeFile(path.join(data,'account/credential-sentinel'),'preserved');
  const env={...process.env,MORSBOT_DESKTOP_DATA_ROOT:data};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(executable,[],{env,windowsHide:true,detached:true,stdio:'ignore'});child.unref();
  const first=await waitFor('First app did not reach its main window',async()=>{
    const state=JSON.parse(await readFile(path.join(data,'test-boot.json'),'utf8'));
    return state.version==='90.0.1'&&state;
  });
  t.diagnostic('Waiting for automatic download, NSIS upgrade and relaunch');
  const second=await waitFor('Updated app did not relaunch',async()=>{
    const state=JSON.parse(await readFile(path.join(data,'test-boot.json'),'utf8'));
    return state.version==='90.0.2'&&state;
  },240000);
  assert.notEqual(first.pid,second.pid);
  assert.equal(await readFile(path.join(data,'preferences.json'),'utf8'),preferences);
  assert.equal(await readFile(path.join(data,'account/credential-sentinel'),'utf8'),'preserved');
  assert.ok(requests.includes('latest.yml'));
  assert.ok(requests.includes(identity.productName+'-90.0.2-Windows-x64-Setup.exe'));
  await mkdir(path.join(root,'test-results'),{recursive:true});
  await writeFile(path.join(root,'test-results/auto-update-acceptance.json'),JSON.stringify({
    feed:'isolated local HTTP',realApp:true,realInstallers:true,from:first.version,to:second.version,
    restarted:true,preferencesPreserved:true,accountFilesPreserved:true,
  },null,2)+'\n');
});
