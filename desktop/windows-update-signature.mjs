import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {verifyUpdate} from './update-signature.mjs';

export async function installerDigest(file){
  const hash=createHash('sha512');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('base64');
}

// Domain separation prevents a signature for another platform or artifact type
// from authorizing a Windows installer or Linux AppImage.
export function signedUpdateMessage(info,platform){
  if(platform!=='win32' && platform!=='linux')throw Error('Unsupported update platform.');
  const linux=platform==='linux';
  const file=info?.files?.[0];
  const version=info?.version;
  const validName=linux ? file?.url===`Morsbot-${version}-Linux-x64.AppImage`
    : /^[a-zA-Z0-9 ._-]+\.exe$/.test(file?.url) && file.url.endsWith('-'+version+'-Windows-x64-Setup.exe');
  if(!/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version) || !validName || info.files.length!==1 ||
     !Number.isSafeInteger(file.size) || file.size<1 || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) ||
     info.packages || file.isAdminRightsRequired || info.path!==file.url || info.sha512!==file.sha512)
    throw Error('Invalid desktop update metadata.');
  return Buffer.from(JSON.stringify([linux?'morsbot.linux-x64.appimage.v1':'morsbot.windows-x64.nsis.v1',info.version,file.url,file.size,file.sha512]));
}

export const windowsUpdateMessage=info=>signedUpdateMessage(info,'win32');

export async function downloadSignedUpdate(updater,info){
  const message=signedUpdateMessage(info,process.platform);
  await verifyUpdate(message, info.morsbotSignature);
  const expected=info.files[0].sha512;
  const files=await updater.downloadUpdate();
  if(files.length!==1 || (await stat(files[0])).size!==info.files[0].size || await installerDigest(files[0])!==expected)
    throw Error('Downloaded update differs from the signed release.');
}
