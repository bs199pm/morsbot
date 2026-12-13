import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {lstat,readdir,realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const exec=promisify(execFile);
const tool=()=>path.join(process.env.SystemRoot,'System32','cmdkey.exe');
const list=async()=> (await exec(tool(),['/list'],{windowsHide:true})).stdout;

// Native vault targets are bound to canonical directory paths. Never enumerate
// or delete credentials outside this application's own managed vault tree.
export async function removeVaultCredentials(directory,{orphanedOnly=false}={}){
  const root=path.resolve(directory,'account','central-v2','vault');
  for(const relative of ['account','account/central-v2','account/central-v2/vault']){
    const info=await lstat(path.resolve(directory,relative)).catch(error=>{if(error.code!=='ENOENT')throw error;});
    if(!info)return;
    if(info.isSymbolicLink())throw Error('Credential cleanup refuses linked vault folders.');
  }
  const targets=[];
  async function scan(folder){
    const entries=await readdir(folder,{withFileTypes:true});
    if(entries.some(entry=>entry.isSymbolicLink()))throw Error('Credential cleanup refuses linked vault folders.');
    if(!orphanedOnly || !entries.some(entry=>entry.name.endsWith('.vault') || entry.name.startsWith('account-v2.sqlite3'))){
      const canonical=path.toNamespacedPath(await realpath(folder));
      const hash=createHash('sha256').update('pulchra:host-v2:vault:path:v1').update(canonical).digest('hex');
      targets.push(hash+'.Pulchra.HostV2.Vault.v1');
    }
    for(const entry of entries)if(entry.isDirectory())await scan(path.join(folder,entry.name));
  }
  await scan(root);
  if(process.platform==='linux'){
    for(const target of targets){
      await exec(process.env.APPDIR ? fileURLToPath(new URL('../bin/secret-tool',import.meta.url)) : 'secret-tool',['clear','service','Pulchra.HostV2.Vault.v1','username',target.split('.')[0]])
        .catch(error=>{if(error.code!==1 || error.stderr?.trim())throw error;});
    }
    return;
  }
  if(process.platform==='darwin'){
    for(const target of targets){
      await exec('/usr/bin/security',['delete-generic-password','-s','Pulchra.HostV2.Vault.v1','-a',target.split('.')[0]])
        .catch(error=>{if(error.code!==44)throw error;});
    }
    return;
  }
  const existing=await list();
  const selected=targets.filter(target=>existing.includes('target='+target));
  for(const target of selected)await exec(tool(),['/delete:'+target],{windowsHide:true});
  if(selected.length){
    const remaining=await list();
    if(selected.some(target=>remaining.includes('target='+target)))throw Error('Windows could not remove the Morsbot vault credential.');
  }
}

export async function removeAllVaultCredentials(directory){
  await removeVaultCredentials(directory);
  const servers=path.join(directory,'servers');
  if((await lstat(servers).catch(error=>{if(error.code!=='ENOENT')throw error;}))?.isSymbolicLink()) throw Error('Reset refuses linked data folders.');
  for(const entry of await readdir(servers,{withFileTypes:true}).catch(error=>{if(error.code!=='ENOENT')throw error;return [];})){
    if(entry.isSymbolicLink()) throw Error('Reset refuses linked data folders.');
    if(entry.isDirectory()) await removeVaultCredentials(path.join(servers,entry.name));
  }
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv.length!==3)throw Error('Supply the Morsbot data directory.');
  await removeAllVaultCredentials(process.argv[2]);
}
