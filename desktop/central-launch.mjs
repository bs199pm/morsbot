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
  if (process.platform !== 'win32') {
    const {safeStorage} = await import('electron');
    if (!safeStorage.isEncryptionAvailable() || (process.platform==='linux' && safeStorage.getSelectedStorageBackend()==='basic_text')) throw Error('Unlock the desktop keyring to access the Morsbot account.');
    return method === 'Protect' ? safeStorage.encryptString(bytes.toString('utf8'))
      : Buffer.from(safeStorage.decryptString(bytes), 'utf8');
  }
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

export async function configureManagedHost(root, serverUrl) {
  const config = path.join(root,'host.json');
  try { await readFile(config); return config; } catch(error) { if(error.code!=='ENOENT')throw error; }
  if(!serverUrl)throw Error('Choose a server in Preferences before starting Morsbot.');
  await createOnce(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(root,'vault'),local_token_stdin:true,
    default_server_url:serverUrl,allow_loopback_server_http:new URL(serverUrl).protocol==='http:'}));
  return config;
}

export async function botLaunchSettings({directory,binary,config,scopeIds,serverUrl,route}) {
  const root = path.resolve(directory,'central-v2');
  await mkdir(root,{recursive:true});
  if (!config) {
    config = await configureManagedHost(root, route?.origin || serverUrl);
    if(route){
      const base=JSON.parse(await readFile(config,'utf8'));
      config=path.join(root,'route-host.json');
      await writeFile(config+'.tmp',JSON.stringify({...base,default_server_url:route.origin,server_transport_url:serverUrl,
        server_ca_certificate:route.certificate ?? base.server_ca_certificate}),{mode:0o600});
      await rename(config+'.tmp',config);
    }
  }
  const file = path.join(root,process.platform === 'darwin' ? 'credential.keychain' : process.platform==='linux' ? 'credential.secret-service' : 'credential.dpapi');
  let protectedBytes;
  try {protectedBytes = await readFile(file);} catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const fresh = Buffer.from('Aa1!' + randomBytes(32).toString('hex'));
    try { await createOnce(file,await protectBytes('Protect',fresh)); } finally {fresh.fill(0);}
    protectedBytes = await readFile(file);
  }
  const secret = await protectBytes('Unprotect',protectedBytes);
  try {
    // The persisted, encrypted credential gives each installation a stable public handle.
    const username='morsbot_'+createHash('sha256').update(protectedBytes).digest('hex').slice(0,24);
    return {binary:path.resolve(binary),config:path.resolve(config),scopeIds,account:{username,passphrase:secret.toString('utf8')}};
  } finally {secret.fill(0);}
}
