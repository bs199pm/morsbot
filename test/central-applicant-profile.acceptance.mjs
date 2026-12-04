import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {writeFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import path from 'node:path';
import {joinedDesktop,startOwner} from './central-desktop-fixture.mjs';

test('the pending Morsbot request displays its published avatar and name style before approval',{timeout:240000},async t=>{
  const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const browserPort=socket.address().port;await new Promise(resolve=>socket.close(resolve));
  await joinedDesktop(t,{startOwner,browserOrigins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],
    approveInBrowser:async({scopeId,directory,owner})=>{
      const fixture=path.join(directory,'applicant.json');
      await writeFile(fixture,JSON.stringify({browserPort,scopeId,hostOrigin:owner.endpoint,token:owner.token}));
      const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
      try {
        const result=await promisify(execFile)(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/bot-applicant.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{
          cwd:path.dirname(process.env.PULCHRA_ACCEPTANCE_FIXTURES),windowsHide:true,timeout:170000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
        assert.match(result.stdout,/1 passed|1 successful/i);
      } catch(error){t.diagnostic(String(error.stdout??'').slice(-3000));t.diagnostic(String(error.stderr??'').slice(-2500));throw Error('Rendered applicant check failed.');}
    }});
});
