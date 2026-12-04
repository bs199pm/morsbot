import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir,unlink} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import {startBotHost,connectBotAccount} from '../desktop/central-account.mjs';
import {removeVaultCredentials} from '../desktop/vault-credentials.mjs';
import {removeFixtureAccount} from './central-fixture-cleanup.mjs';

const fixtures=pathToFileURL(path.resolve(process.env.PULCHRA_ACCEPTANCE_FIXTURES)+path.sep);
const {centralServer}=await import(new URL('central-server-fixture.mjs',fixtures));
const {testDirectory}=await import(new URL('test-workspace.mjs',fixtures));

test('reinstall repairs only an orphaned Morsbot vault credential',async t=>{
  const sdk=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',import.meta.resolve('@pulchra/standard-library/central/node'))));
  const server=await centralServer(t,{path:process.env.PULCHRA_SERVER_BINARY,sha256:sdk.serverSha256});
  const directory=await testDirectory(t,'morsbot-orphaned-vault-');
  const vault=path.join(directory,'account/central-v2/vault');
  await mkdir(vault,{recursive:true});
  const config=path.join(directory,'host.json');
  await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:vault,default_server_url:server.origin,
    allow_loopback_server_http:true,local_token_stdin:true,media_tools_dir:process.env.PULCHRA_MEDIA_TOOLS}));
  const credentials={username:'orphan_bot',passphrase:'Aa1!'+randomBytes(32).toString('hex')};
  let host;
  t.after(async()=>{await host?.stop();await removeVaultCredentials(directory);});
  const launch=()=>startBotHost({binary:process.env.PULCHRA_V2_BINARY,config});
  host=await launch();
  const original=await connectBotAccount(host.client,credentials,{dataDirectory:directory});
  await host.stop();host=await launch();
  const preserved=await connectBotAccount(host.client,credentials,{dataDirectory:directory});
  assert.equal(preserved.identityId,original.identityId,'An intact vault must survive cleanup unchanged.');
  await host.stop();host=null;
  // Reproduce the previous uninstaller: files disappear but Windows retains
  // the native pointer. Every removed file is inside this disposable vault.
  for(const entry of await readdir(vault,{recursive:true,withFileTypes:true})){
    if(entry.isFile() && (entry.name.endsWith('.vault') || entry.name.startsWith('account-v2.sqlite3')))
      await unlink(path.join(entry.parentPath,entry.name));
  }
  host=await launch();
  await assert.rejects(connectBotAccount(host.client,credentials),error=>error.code==='unavailable');
  const recovered=await connectBotAccount(host.client,{...credentials,username:'reinstalled_bot'},{dataDirectory:directory});
  assert.notEqual(recovered.identityId,original.identityId);
  await removeFixtureAccount(host.client,{...credentials,username:'reinstalled_bot'});
});
