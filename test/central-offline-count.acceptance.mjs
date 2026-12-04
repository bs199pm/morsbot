import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {writeFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import path from 'node:path';
import {joinedDesktop,startOwner} from './central-desktop-fixture.mjs';

test('the initial channel counts an offline bot before and after visiting User Management',{timeout:240000},async t=>{
 const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
 const browserPort=socket.address().port;await new Promise(resolve=>socket.close(resolve));
 const {owner,ownerCredentials,scopeId,directory,click,page}=await joinedDesktop(t,{preexistingChannel:true,startOwner,browserOrigins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort]});
 await click('Stop bot');await page.getByRole('button',{name:'Start bot',exact:true}).waitFor();
 await owner.client.account.lock();
 const fixture=path.join(directory,'offline-count.json');
 await writeFile(fixture,JSON.stringify({browserPort,scopeId,hostOrigin:owner.endpoint,token:owner.token,username:ownerCredentials.username,password:ownerCredentials.passphrase}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 try{
  const result=await promisify(execFile)(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/bot-offline-count.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{cwd:path.dirname(process.env.PULCHRA_ACCEPTANCE_FIXTURES),windowsHide:true,timeout:170000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
  t.diagnostic(result.stdout.slice(-1000));assert.match(result.stdout,/1 passed|1 successful/i);
 }catch(error){t.diagnostic(String(error.stdout??'').slice(-2000));t.diagnostic(String(error.stderr??'').slice(-3500));throw Error('Rendered offline member count failed.');}
});
