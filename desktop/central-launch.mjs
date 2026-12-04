import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {link, mkdir, readFile, rename, unlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';

const dpapi = [
  "$ErrorActionPreference='Stop'",
  'Add-Type -AssemblyName System.Security',
  '$inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
  '$result=[Security.Cryptography.ProtectedData]::METHOD($inputBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Console]::Out.Write([Convert]::ToBase64String($result))',
].join(';');

async function protectBytes(method, bytes) {
  const shell = path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const child = spawn(shell,['-NoProfile','-NonInteractive','-Command',dpapi.replace('METHOD',method)],
    {windowsHide:true,stdio:['pipe','pipe','ignore'],timeout:15000});
  let output = '';
  child.stdout.on('data', chunk=>{output+=chunk;});
  const completed = new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.stdin.on('error',reject);
    child.once('close', code=>code===0?resolve():reject(Error('Windows could not access the Morsbot account credential.')));
  });
  child.stdin.end(bytes.toString('base64'));
  await completed;
  return Buffer.from(output,'base64');
}

// Publish only complete files. Concurrent launches read the same winning credential.
async function createOnce(file, contents) {
  const temporary = file + '.' + randomUUID();
  try {
    await writeFile(temporary, contents, {flag:'wx',mode:0o600});
    try { await link(temporary,file); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  } finally { await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;}); }
}

export async function configureManagedHost(root) {
  const config = path.join(root,'host.json');
  await createOnce(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(root,'vault'),local_token_stdin:true}));
  const settings = JSON.parse(await readFile(config,'utf8'));
  if (settings.default_server_url || process.env.PULCHRA_SERVER_URL || !process.env.LOCALAPPDATA) return config;
  const file = path.join(process.env.LOCALAPPDATA,'PulchraServer','Server address.txt');
  let address;
  try { address = (await readFile(file,'utf8')).trim(); }
  catch (error) { if (error.code === 'ENOENT') return config; throw error; }
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(address)?.[1];
  if (!port || Number(port)>65535) throw Error('Invalid local Pulchra Server installer address.');
  const temporary = config + '.' + randomUUID();
  try {
    await writeFile(temporary,JSON.stringify({...settings,default_server_url:address,allow_loopback_server_http:true}),{flag:'wx',mode:0o600});
    await rename(temporary,config);
  } finally { await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;}); }
  return config;
}

export async function botLaunchSettings({directory,binary,config,scopeIds}) {
  const root = path.resolve(directory,'central-v2');
  await mkdir(root,{recursive:true});
  if (!config) config = await configureManagedHost(root);
  const file = path.join(root,'credential.dpapi');
  let protectedBytes;
  try {protectedBytes = await readFile(file);} catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const fresh = Buffer.from('Aa1!' + randomBytes(32).toString('hex'));
    try { await createOnce(file,await protectBytes('Protect',fresh)); } finally {fresh.fill(0);}
    protectedBytes = await readFile(file);
  }
  const secret = await protectBytes('Unprotect',protectedBytes);
  try {
    // The persisted, randomized DPAPI blob gives each installation a stable public handle.
    const username='morsbot_'+createHash('sha256').update(protectedBytes).digest('hex').slice(0,24);
    return {binary:path.resolve(binary),config:path.resolve(config),scopeIds,account:{username,passphrase:secret.toString('utf8')}};
  } finally {secret.fill(0);}
}
