import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,availableCatalog,until} from './central-desktop-fixture.mjs';

test('fresh desktop starts without a model or community, restarts, resets, and joins a community',async t=>{
  const {page,owner,channel,catalog,review,check}=await joinedDesktop(t,{
    installedServer:true,
    beforeCatalog:availableCatalog,
    beforeInvite:async(app,page)=>{
      const state=()=>page.evaluate(()=>window.morsbot.state());
      assert.equal((await state()).ai.modelPath,null);
      assert.deepEqual((await state()).controls.disabledModules,[]);
      for(let attempt=0;attempt<3;attempt++){
        await page.evaluate(()=>window.morsbot.start(''));
        await until(async()=>{
          const current=await state();
          assert.notEqual(current.phase,'Error',JSON.stringify(current.logs));
          return current.phase==='Running';
        }).catch(async error=>{
          const current=await state();
          t.diagnostic(JSON.stringify({attempt,phase:current.phase,running:current.running,logs:current.logs.slice(-5)}));
          throw error;
        });
        assert.deepEqual((await state()).communities,[]);
        assert.equal((await state()).ai.running,false);
        if(attempt<2)await page.evaluate(()=>window.morsbot.stop());
        if(attempt===1)await page.evaluate(()=>window.morsbot.reset('RESET'));
      }
    },
  });
  assert.equal((await check()).phase,'Running');
  const command=catalog.commands.find(command=>command.name==='morsbot ping');
  assert.ok(command);
  const requestId=newRequestId();
  await owner.client.bot.call({requestId,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],
    invocation:{kind:'command',commandId:command.commandId,arguments:'{}'}});
  await until(async()=>(await owner.client.bot.status(requestId)).messages?.messages.length);
  await page.evaluate(()=>window.morsbot.stop());
  assert.equal((await check()).phase,'Stopped');
});
