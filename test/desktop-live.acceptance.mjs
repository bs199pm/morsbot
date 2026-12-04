import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile,mkdir,link} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {newRequestId} from '@pulchra/standard-library';
import {chooseModel,joinedDesktop,until} from './central-desktop-fixture.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
test('desktop runs live inference, shows central community activity and reconnects the same account',{timeout:300000},async t=>{
  assert.ok(process.env.MORSBOT_TEST_MODEL,'Set MORSBOT_TEST_MODEL to a local GGUF file.');
  const {app,page:window,scopeId,owner,desktop,review,channel,click,check}=await joinedDesktop(t,{
    beforeInvite:(app,page)=>chooseModel(app,page,path.resolve(process.env.MORSBOT_TEST_MODEL)),
    async branding(client,scopeId) {
      const avatar=await client.asset.create({scopeId,requestId:newRequestId(),kind:'avatar',contentBase64:(await readFile(path.join(root,'assets/avatar.jpg'))).toString('base64')});
      await until(async()=>(await client.file.upload(avatar.fileId)).availableRemotely);
      const current=await client.community.appearance(scopeId);
      await client.community.setAppearance({scopeId,requestId:newRequestId(),revision:Number(current.revision),details:{...current.details,avatarFileId:avatar.fileId,avatarStillFileId:null}});
    }
  });
  const beforeSwap=await window.evaluate(()=>window.morsbot.state());
  const secondModel=path.join(desktop,'second-model.gguf');
  await link(path.resolve(process.env.MORSBOT_TEST_MODEL),secondModel);
  await chooseModel(app,window,secondModel);
  const afterSwap=await window.evaluate(()=>window.morsbot.state());
  assert.equal(afterSwap.phase,'Running');assert.equal(afterSwap.ai.status,'Running');
  assert.equal(afterSwap.startedAt,beforeSwap.startedAt,'Switching models must not restart the bot');
  assert.deepEqual(afterSwap.communities.map(c=>({id:c.id,online:c.online})),beforeSwap.communities.map(c=>({id:c.id,online:c.online})));
  const config=JSON.parse(await readFile(path.join(desktop,'config/morsreply/ai.json'),'utf8'));
  const response=await fetch(config.baseUrl+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:'morsreply',messages:[{role:'user',content:'What is 17 plus 26? Answer only with the number.'}],max_tokens:32}),signal:AbortSignal.timeout(60000)});
  assert.equal(response.ok,true);assert.match((await response.json()).choices[0].message.content,/43/);
  t.diagnostic('Model switched through the UI, bot stayed connected, and the replacement generated a reply.');
  assert.equal((await window.evaluate(() => window.morsbot.state())).metrics.displaySamples, 0);
  const receivedBefore = (await window.evaluate(() => window.morsbot.state())).metrics.events;
  await owner.client.message.send({requestId:newRequestId(),scopeId:channel.scopeId,text:'Morsbot metrics acceptance event'});
  for(let attempt=0; attempt<60; attempt++) {
    if((await window.evaluate(() => window.morsbot.state())).metrics.events > receivedBefore) break;
    await delay(500);
  }
  const metrics = (await window.evaluate(() => window.morsbot.state())).metrics;
  assert.ok(metrics.events > receivedBefore); assert.ok(metrics.total > 0); assert.equal(metrics.displaySamples, 0);
  t.diagnostic(`Metrics captured ${metrics.events} stream records and ${metrics.displaySamples} displayed command samples (none submitted).`);
  assert.equal(await window.getByRole('link', {name:'Metrics', exact:true}).count(), 0);
  await window.getByRole('heading', {name:'Metrics', exact:true}).waitFor();
  assert.deepEqual(await window.locator('#metrics canvas').evaluateAll(nodes=>nodes.map(node=>[node.id,!!Chart.getChart(node)])),
    ['errors','warnings','events','latency','queue-depth','queue-wait'].map(key=>['chart-'+key,true]));
  await mkdir(path.join(root, 'test-results'), {recursive:true});
  await window.screenshot({path:path.join(root, 'test-results/desktop-metrics.png'), fullPage:true});
  await window.getByRole('link', {name:'Overview', exact:true}).click();

  await window.waitForFunction(() => {
    const image = document.querySelector('#community-list .community-avatar img');
    return image?.complete && image.naturalWidth > 0;
  }, null, {timeout:20000});
  assert.equal(await window.locator('#community-list code').count(), 0);
  await window.waitForFunction(() => [...document.querySelectorAll('#logs .log-line')].some(row => {
    const image = row.querySelector('.log-avatar img');
    return /Received 1 channel message/.test(row.textContent) && image?.complete && image.naturalWidth > 0;
  }), null, {timeout:20000});
  const activity = (await window.evaluate(() => window.morsbot.state())).logs;
  const communityDiagnostics = activity.filter(line => line.source === 'morsbot.worker' && line.communityId !== null);
  assert.ok(activity.every(line => line.schemaVersion === 1 && Number.isSafeInteger(line.timestamp) && line.fields));
  assert.ok(!activity.some(line => ['invalid_native_log','invalid_worker_log','invalid_log_record'].includes(line.fields.event)), 'All producers must emit valid structured records');
  assert.ok(communityDiagnostics.some(line => line.fields.event === 'channel_messages_received' && line.fields.channelId === channel.scopeId));
  assert.ok(communityDiagnostics.length > 0, 'Central community work must produce attributed activity.');
  for (const line of communityDiagnostics) assert.equal(line.communityId, scopeId, line.text);
  t.diagnostic(`${communityDiagnostics.length} central community diagnostics have the correct source.`);
  assert.equal(await window.locator('.history-segment').count(), 96);
  const historyBeforeRestart = (await window.evaluate(() => window.morsbot.state())).communities[0].history;
  assert.ok(historyBeforeRestart.total >= communityDiagnostics.length);
  assert.ok(historyBeforeRestart.error > 0 || historyBeforeRestart.info > 0);

  await mkdir(path.join(root, 'test-results'), {recursive:true});
  await window.screenshot({path:path.join(root, 'test-results/desktop-community-logs.png'), fullPage:true});
  await window.waitForFunction(() => document.getElementById('uptime').textContent !== '00:00:00');
  await click('Stop bot');
  await until(async()=>(await check()).phase==='Stopped');
  await window.waitForFunction(async()=>!(await window.morsbot.state()).ai.running);
  await click('Start bot');
  await until(async()=>(await check()).communities.some(c=>c.id===scopeId&&c.online));
  assert.ok((await owner.client.bot.list({scopeId:channel.scopeId,after:''})).items.some(c=>c.botIdentity===review.identityId&&c.status==='available'));
  await click('Stop bot');
  await until(async()=>(await check()).phase==='Stopped');
  await click('Remove Invited community');
  await click('Remove community');
  await until(async()=>!(await check()).communities.some(c=>c.id===scopeId));
  assert.ok(!(await owner.client.community.members({scopeId,after:''})).items.some(m=>m.identityId===review.identityId&&m.state==='active'));
});
