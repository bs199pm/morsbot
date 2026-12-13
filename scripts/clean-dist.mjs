import fs, {realpath,lstat,readdir} from 'node:fs/promises';
import path from 'node:path';
import {distDirectory} from './dist-directory.mjs';

// Called only after successful packaging/acceptance. Keep the current build and
// unrelated files; remove superseded version folders and legacy flat output.
export async function cleanDist(root,version,{preserveRelease=false}={}) {
  const directory=distDirectory(await realpath(root),version);
  if((await lstat(directory)).isSymbolicLink() || await realpath(directory)!==directory)throw new Error('Refusing redirected dist directory.');
  const installer=`Morsbot-${version}-Windows-x64-Setup.exe`;
  const keep=new Set([installer,installer+'.blockmap','latest.yml','morsbot-mac.json','latest-linux.yml',`Morsbot-${version}-Linux-x64.AppImage`,`Morsbot-${version}-macOS-arm64.zip`,`Morsbot-${version}-macOS-arm64.dmg`,`Morsbot-${version}-Linux-x64.deb`]);
  for(const name of [installer]) {
    const file=path.join(directory,name),info=await lstat(file);
    if(!info.isFile() || info.isSymbolicLink() || !info.size || await realpath(file)!==file)throw new Error(`Current build asset missing or redirected: ${name}`);
  }
  const artifact=name=>/^Morsbot-\d+\.\d+\.\d+-Windows-x64-Setup\.(?:exe(?:\.blockmap)?|__uninstaller\.exe)$/.test(name)
    || /^Morsbot-\d+\.\d+\.\d+-macOS-arm64\.zip$/.test(name)
    || /^Morsbot-\d+\.\d+\.\d+-Linux-x64\.AppImage$/.test(name)
    || /^Morsbot-AI-[a-f0-9]{16}\.7z(?:\.\d+)?$/.test(name)
    || /^morsbot-desktop-\d+\.\d+\.\d+-x64\.nsis\.7z$/.test(name);
  const obsolete=(await readdir(directory)).filter(name=>!keep.has(name) && (
    artifact(name) || !preserveRelease && ['release.json','SHA256SUMS'].includes(name)))
    .map(name=>({file:path.join(directory,name),directory:false}));
  const dist=path.dirname(directory);
  const older=name=>{
    if(!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(name)) return false;
    const parts=name.slice(1).split('.').map(BigInt), current=version.split('.').map(BigInt);
    for(let i=0;i<3;i++) if(parts[i]!==current[i]) return parts[i]<current[i];
    return false;
  };
  for(const name of await readdir(dist)) {
    const folder=older(name) || name==='win-unpacked';
    if(folder || artifact(name) || ['release.json','SHA256SUMS','builder-debug.yml','builder-effective-config.yaml'].includes(name))
      obsolete.push({file:path.join(dist,name),directory:folder});
  }
  // Audit every target and descendant before deleting anything. Never traverse
  // junctions/symlinks, or allow a generated path to escape this dist directory.
  async function audit(file,folder) {
    const relative=path.relative(dist,file), info=await lstat(file);
    if(!relative || relative==='..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative)
      || info.isSymbolicLink() || await realpath(file)!==file)
      throw new Error(`Refusing redirected artifact: ${file}`);
    if(folder ? !info.isDirectory() : !info.isFile()) throw new Error(`Refusing non-file or unexpected artifact: ${file}`);
    if(folder) for(const entry of await readdir(file,{withFileTypes:true})) await audit(path.join(file,entry.name),entry.isDirectory());
  }
  for(const item of obsolete) await audit(item.file,item.directory);
  const removed=[];
  for(const item of obsolete) {
    const name=path.relative(dist,item.file);
    try {
      await fs.rm(item.file,{recursive:item.directory,maxRetries:3,retryDelay:200});
      removed.push(name);
    } catch(error) {
      // Retention is best effort for old folders. Current-build metadata must
      // still be invalidated successfully when packaging without acceptance.
      if(!item.directory || !['EPERM','EACCES','EBUSY','ENOTEMPTY'].includes(error.code))throw error;
      console.warn(`Cleanup deferred for old output ${name} (${error.code}); the current build is retained.`);
    }
  }
  return removed;
}
