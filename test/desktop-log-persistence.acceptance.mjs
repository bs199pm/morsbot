import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {_electron as electron} from 'playwright-core';
import {Controller} from '../desktop/controller.mjs';
import {createLogRecord} from '@pulchra/standard-library/logging';

test('desktop reloads persisted logs after reopening and exports beyond the live tail', {timeout:60000},async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'morsbot-log-ui-'));
  const runtime=fileURLToPath(new URL('../',import.meta.url));
  let app;
  t.after(async()=>{await app?.close();await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200});});
  const producer=new Controller({directory,runtime,version:'1.2.3'});await producer.init();
  const now=Math.floor(Date.now()/1000);
  producer.log('Expired entry',{timestamp:now-8*86400});
  for(let i=0;i<310;i++) producer.receiveLog(JSON.stringify(createLogRecord(`Persistent entry ${i}`,{source:'native',invocationId:i>=307?'a'.repeat(64):null,userId:i===309?'b'.repeat(64):null,level:i===0?'error':'info',timestamp:now-310+i})),'stderr');
  for(const [invocationId,elapsedMs] of [['1'.repeat(64),1250],['2'.repeat(64),3750]]) {
    producer.history.displayed({source:'sdk.command_display',communityId:'3'.repeat(64),invocationId,
      fields:{event:'command_displayed',elapsedMs,acknowledgedAt:now*1000}});
  }
  await producer.stop();
  const env={...process.env,MORSBOT_DESKTOP_DATA_ROOT:directory};delete env.ELECTRON_RUN_AS_NODE;
  const launch=async()=>{
    app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[path.join(runtime,'desktop/main.mjs')],env});
    const page=await app.firstWindow();await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();return page;
  };
  let page=await launch();
  await page.getByRole('heading',{name:'Command latency',exact:true}).waitFor();
  await page.locator('.log-output').getByText('Persistent entry 309',{exact:true}).waitFor();
  assert.equal(await page.locator('#metric-latency').textContent(),'2500.0 ms');

  assert.equal(await page.locator('.log-line').count(),250);
  const expectedLog=await page.evaluate(async()=>(await window.morsbot.state()).logs.find(line=>line.text==='Persistent entry 309'));
  const detail=page.getByRole('dialog',{name:'Log details',exact:true});
  await page.locator('.log-line').filter({hasText:'Persistent entry 309'}).locator('.log-time').click();
  await detail.waitFor({timeout:3000});
  assert.deepEqual(JSON.parse(await detail.locator('pre').textContent()),expectedLog);
  await page.keyboard.press('Escape');
  assert.equal(await detail.isVisible(),false);

  await page.getByRole('link',{name:'Logs',exact:true}).click({timeout:3000});
  await page.getByRole('heading',{name:'Logs',exact:true}).waitFor();
  await page.getByLabel('Group by invocation',{exact:true}).check();
  assert.equal(await page.locator('.log-line').count(),248);
  assert.equal(await page.locator('.log-output').getByText('Persistent entry 307',{exact:true}).isVisible(),true);
  assert.equal(await page.locator('.log-output').getByText('Persistent entry 309',{exact:true}).count(),0);
  await page.getByRole('button',{name:`Expand invocation ${'a'.repeat(64)}`,exact:true}).click();
  assert.equal(await detail.isVisible(),false,'Expanding a group must not open JSON.');
  assert.equal(await page.locator('.log-child').count(),2);
  assert.equal(await page.locator('.log-line').count(),250);
  await page.getByRole('link',{name:'Overview',exact:true}).click();
  assert.equal(await page.getByLabel('Group by invocation',{exact:true}).isChecked(),true);
  assert.equal(await page.locator('.log-child').count(),2);
  await page.getByRole('link',{name:'Logs',exact:true}).click();
  await page.getByRole('button',{name:`Collapse invocation ${'a'.repeat(64)}`,exact:true}).click();
  await page.getByRole('button',{name:'Sort by timestamp',exact:true}).click();
  assert.equal(await page.locator('.log-line').first().locator('.log-details-trigger').textContent(),'Persistent entry 307');
  await page.getByRole('button',{name:'Sort by timestamp',exact:true}).click();
  await page.getByLabel('Group by invocation',{exact:true}).uncheck();
  assert.equal(await page.locator('.log-line').count(),250);

  const logButton=page.locator('.log-line').filter({hasText:'Persistent entry 309'}).getByRole('button');
  await logButton.focus();
  await page.keyboard.press('Enter');
  await detail.waitFor();
  assert.equal(await detail.locator('pre').textContent(),JSON.stringify(expectedLog,null,2));
  await detail.getByRole('button',{name:'Close',exact:true}).click();
  assert.equal(await logButton.evaluate(button=>button===document.activeElement),true);

  for(const size of [{width:1920,height:1080},{width:980,height:720}]) {
    await page.setViewportSize(size);
    const layout=await page.evaluate(()=>{
      const main=document.querySelector('main'),logs=document.querySelector('#logs');
      return {bottom:logs.getBoundingClientRect().bottom,expected:innerHeight-parseFloat(getComputedStyle(main).paddingBottom),
        height:logs.clientHeight,overflow:document.documentElement.scrollHeight>innerHeight,
        scrolls:logs.scrollHeight>logs.clientHeight};
    });
    assert.ok(Math.abs(layout.bottom-layout.expected)<2,JSON.stringify(layout));
    assert.ok(layout.height>size.height*.6,JSON.stringify(layout));
    assert.equal(layout.overflow,false);
    assert.equal(layout.scrolls,true);
  }
  await page.getByRole('link',{name:'Overview',exact:true}).click();
  assert.equal(await page.locator('#logs').isVisible(),true);
  assert.equal(await page.locator('.log-line').count(),250);
  await page.getByRole('link',{name:'Logs',exact:true}).click();

  const savedBeforeClear=await readFile(path.join(directory,'logs/activity.jsonl'),'utf8');
  await page.getByRole('button',{name:'Clear table',exact:true}).click();
  assert.equal(await page.locator('.log-line').count(),0);
  assert.equal(await readFile(path.join(directory,'logs/activity.jsonl'),'utf8'),savedBeforeClear);
  const clearedState=await page.evaluate(()=>window.morsbot.state());
  await app.evaluate(({BrowserWindow},state)=>BrowserWindow.getAllWindows()[0].webContents.send('morsbot:state',state),clearedState);
  assert.equal(await page.locator('.log-line').count(),0,'A state refresh must not restore locally cleared rows.');
  await app.evaluate(({BrowserWindow},state)=>BrowserWindow.getAllWindows()[0].webContents.send('morsbot:state',state),
    {...clearedState,logSequence:clearedState.logSequence+1,logs:[...clearedState.logs,createLogRecord('New entry after clear',{source:'native'})]});
  await page.locator('.log-output').getByText('New entry after clear',{exact:true}).waitFor();
  assert.equal(await page.locator('.log-line').count(),1);
  await app.close();app=undefined;
  page=await launch();
  await page.locator('.log-output').getByText('Persistent entry 309',{exact:true}).waitFor();
  const exported=path.join(directory,'export.csv');
  await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath});},exported);
  await page.getByRole('button',{name:'Filter level',exact:true}).click();
  await page.locator('#log-level-filter').selectOption('info');
  await page.locator('#log-filter-form').getByRole('button',{name:'Apply',exact:true}).click();
  await page.getByRole('button',{name:'Sort by timestamp',exact:true}).click();
  await page.getByRole('link',{name:'Logs',exact:true}).click();
  assert.equal(await page.locator('[data-log-column="timestamp"]').getAttribute('aria-sort'),'descending');
  assert.equal(await page.locator('[data-filter="level"]').getAttribute('data-active'),'true');

  await page.getByRole('button',{name:'Export logs',exact:true}).click();
  await page.getByText('Exported 309 log entries.',{exact:true}).waitFor();
  const csv=await readFile(exported,'utf8'),rows=csv.trim().split('\r\n');
  assert.equal(rows.length,310,'Export includes matching rows outside the displayed page.');
  assert.match(rows[0],/"Morsbot version","Calling user ID"/);
  assert.ok(rows[1].includes(`"1.2.3","${'b'.repeat(64)}"`));
  assert.equal(await page.locator('#logs th').count(),6,'Export-only metadata does not add table columns');
  assert.match(rows[1],/Persistent entry 309/);assert.match(rows.at(-1),/Persistent entry 1[",]/);
  assert.doesNotMatch(csv,/Expired entry|Persistent entry 0[",]/);
  assert.doesNotMatch(await readFile(path.join(directory,'logs/activity.jsonl'),'utf8'),/Expired entry/);
  await app.evaluate(({dialog})=>{dialog.showSaveDialog=async()=>({canceled:true});});
  await page.getByRole('button',{name:'Export logs',exact:true}).click();
  await page.waitForFunction(()=>!document.getElementById('export-logs').disabled);
  assert.equal(await readFile(exported,'utf8'),csv);
  await page.getByRole('button',{name:'Filter level',exact:true}).click();
  await page.locator('#clear-log-filter').click();
  await page.getByRole('button',{name:'Delete all logs',exact:true}).click();
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.notEqual(await readFile(path.join(directory,'logs/activity.jsonl'),'utf8'),'');
  await page.getByRole('button',{name:'Delete all logs',exact:true}).click();
  await page.locator('#delete-logs-dialog').getByRole('button',{name:'Delete all logs',exact:true}).click();
  await page.getByText('All saved logs deleted.',{exact:true}).waitFor();
  assert.equal(await page.locator('.log-line').count(),0);
  assert.equal(await readFile(path.join(directory,'logs/activity.jsonl'),'utf8'),'');
  await app.close();app=undefined;
  page=await launch();
  assert.equal(await page.locator('.log-line').count(),0,'Deleted logs must not return after reopening.');
  await app.close();app=undefined;
  const fresh=new Controller({directory,runtime});await fresh.init();fresh.log('Recorded after deletion');await fresh.stop();
  page=await launch();
  await page.locator('.log-output').getByText('Recorded after deletion',{exact:true}).waitFor();
  await page.evaluate(()=>window.morsbot.reset('RESET'));
  await page.getByText('Logs will appear here when you start the bot.',{exact:true}).waitFor();
  await app.close();app=undefined;
  page=await launch();
  await page.getByText('Logs will appear here when you start the bot.',{exact:true}).waitFor();
});
