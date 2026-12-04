import {mkdir, writeFile, access, readdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {downloadFile} from './ai-download.mjs';
const exec=promisify(execFile);
const root=fileURLToPath(new URL('../',import.meta.url));
const bundle=path.join(root,'ai/desktop');
const runtime={file:'vulkan-runtime.zip',size:37528480,sha256:'fbab055f598dcd628f773db531741c64d14c652e7eefb2dfebc6953e8bcaf197',url:'https://github.com/ggml-org/llama.cpp/releases/download/b12058/llama-b12058-bin-win-vulkan-x64.zip'};
async function verify(file, expected) {
 const hash=createHash('sha256'); for await(const chunk of createReadStream(file)) hash.update(chunk);
 if(hash.digest('hex')!==expected) throw new Error(`AI artifact checksum mismatch: ${file}`);
}
export async function prepareAI() {
 await mkdir(bundle,{recursive:true});
 const zip=path.join(bundle,runtime.file);
 try {await access(zip);} catch(error) {if(error.code!=='ENOENT') throw error; if(process.env.PULCHRA_OFFLINE==='1')throw Error(`Offline prerequisite missing: ${zip}`); await downloadFile(runtime,bundle,undefined,()=>{});}
 await verify(zip,runtime.sha256);
 const destination=path.join(bundle,'runtime');
 await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command','Expand-Archive -LiteralPath $env:MORSBOT_AI_ZIP -DestinationPath $env:MORSBOT_AI_DEST -Force'],{windowsHide:true,env:{...process.env,MORSBOT_AI_ZIP:zip,MORSBOT_AI_DEST:destination}});
 const executable=(await readdir(destination,{recursive:true})).find(file=>path.basename(file)==='llama-server.exe');
 if(!executable) throw new Error('GPU runtime server missing.');
 await writeFile(path.join(bundle,'installed.json'),JSON.stringify({executable,backend:'vulkan'}));
 return bundle;
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {await prepareAI(); console.log('Verified bundled GPU AI is ready.');}
