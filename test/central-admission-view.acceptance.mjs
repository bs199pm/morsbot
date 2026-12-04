import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {writeFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import path from 'node:path';
import {joinedDesktop,startOwner,until} from './central-desktop-fixture.mjs';

test('an open default channel shows the admitted bot and runs its newly available commands',{timeout:240000},async t=>{
  const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const browserPort=socket.address().port;await new Promise(resolve=>socket.close(resolve));
  await joinedDesktop(t,{preexistingChannel:true,startOwner,browserOrigins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],
    approveInBrowser:async({scopeId,channel,directory,owner,ownerCredentials,check})=>{
      await owner.client.account.lock();
      const fixture=path.join(directory,'admission-view.json');
      await writeFile(fixture,JSON.stringify({admissionView:true,browserPort,scopeId,channelId:channel.scopeId,hostOrigin:owner.endpoint,token:owner.token,username:ownerCredentials.username,password:ownerCredentials.passphrase}));
      const connected=until(async()=>(await check()).communities.some(c=>c.id===scopeId&&c.online),400)
        .then(()=>writeFile(fixture+'.connected','connected'));
      connected.catch(()=>{});
      const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
      try {
        const result=await promisify(execFile)(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/bot-admission-view.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{
          cwd:path.dirname(process.env.PULCHRA_ACCEPTANCE_FIXTURES),windowsHide:true,timeout:170000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
        t.diagnostic(result.stdout.slice(-2500));
        assert.match(result.stdout,/1 passed|1 successful/i);
        await connected;
      } catch(error){t.diagnostic(String(error.stdout??'').slice(-4500));t.diagnostic(String(error.stderr??'').slice(-2500));throw Error('Rendered admission view failed.');}
    }});
});
