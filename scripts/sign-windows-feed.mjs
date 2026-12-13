import {sign} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import yaml from 'js-yaml';
import {signedUpdateMessage,installerDigest} from '../desktop/windows-update-signature.mjs';

export async function signWindowsFeed(installer,feed,version,key){
  const text=await readFile(feed,'utf8');
  const info=yaml.load(text);
  const message=signedUpdateMessage(info,path.basename(feed)==='latest-linux.yml'?'linux':'win32');
  if(info.version!==version || info.files[0].url!==path.basename(installer) ||
     info.morsbotSignature!==undefined || await installerDigest(installer)!==info.files[0].sha512)
    throw Error('Windows update feed does not match the installer being signed.');
  await writeFile(feed,text.trimEnd()+'\nmorsbotSignature: '+sign(null,message,key).toString('base64')+'\n');
}
