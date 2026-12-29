import {readFile, writeFile, rm} from 'node:fs/promises';
import path from 'node:path';

import {downloadSignedUpdate} from './windows-update-signature.mjs';

const resumeFile=directory=>path.join(directory,'resume-after-update');
export async function saveUpdateResume(directory,running) {
  if(running) await writeFile(resumeFile(directory),'resume\n',{mode:0o600});
  else await rm(resumeFile(directory),{force:true});
}
export async function consumeUpdateResume(directory) {
  let value;
  try {value=await readFile(resumeFile(directory),'utf8');}
  catch(error) {if(error.code==='ENOENT')return false;throw error;}
  await rm(resumeFile(directory));
  return value==='resume\n';
}

export function startAutomaticUpdates({updater,prepareInstall,onError,intervalMs=15*60*1000,download=downloadSignedUpdate}) {
  updater.disableWebInstaller=true;
  updater.autoDownload=false;
  updater.autoInstallOnAppQuit=false;
  updater.allowPrerelease=false;
  updater.allowDowngrade=false;
  let checking=false,stopped=false;
  // electron-updater emits errors as well as rejecting its promises.
  updater.on('error',onError);
  async function check() {
    if(checking||stopped)return;
    checking=true;
    try {
      const result=await updater.checkForUpdates();
      if(!result?.isUpdateAvailable||stopped)return;
      await download(updater,result.updateInfo);
      if(stopped)return;
      await prepareInstall(result.updateInfo?.version);
      updater.quitAndInstall(true,true);
    } catch(error) {onError(error);}
    finally {checking=false;}
  }
  const timer=setInterval(()=>void check(),intervalMs);timer.unref();
  void check();
  return {check,stop(){stopped=true;clearInterval(timer);}};
}
