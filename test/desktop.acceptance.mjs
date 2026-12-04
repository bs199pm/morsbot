import assert from 'node:assert/strict';
import {mkdtemp, rm, mkdir, readFile, writeFile, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import test from 'node:test';
import {_electron as electron} from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
test('standalone control panel: first launch, validation, settings persistence and reset', {timeout: 60000}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'morsbot-desktop-'));
  let app;
  t.after(async () => {await app?.close(); await rm(directory, {recursive:true, force:true, maxRetries:5, retryDelay:200});});
  const env = {...process.env, MORSBOT_DESKTOP_DATA_ROOT:directory};
  delete env.ELECTRON_RUN_AS_NODE;
  const executablePath = process.env.MORSBOT_TEST_EXE || createRequire(import.meta.url)('electron');
  const launch = async () => {
    app = await electron.launch({executablePath, args: process.env.MORSBOT_TEST_EXE ? [] : [path.join(root, 'desktop/main.mjs')], env});
    const page = await app.firstWindow();
    await page.getByRole('heading', {name:'Overview'}).waitFor();
    return page;
  };
  await writeFile(path.join(directory,'preferences.json'),JSON.stringify({communities:[{id:'ab'.repeat(32),name:'Legacy community'}]}));
  let page = await launch();
  await page.getByRole('button',{name:'Remove Legacy community',exact:true}).click();
  await page.getByRole('button',{name:'Remove community',exact:true}).click();
  await page.locator('#remove-dialog').waitFor({state:'hidden'});
  assert.deepEqual(JSON.parse(await readFile(path.join(directory,'preferences.json'),'utf8')).communities,[]);
  await assert.rejects(access(path.join(directory,'account','central-v2','credential.dpapi')),{code:'ENOENT'});
  const originalSize = await page.evaluate(() => ({width:innerWidth,height:innerHeight}));
  for(const width of [1920,2560,980]) {
    await page.setViewportSize({width,height:1080});
    await page.waitForTimeout(200);
    const layout = await page.evaluate(() => {
      const main = document.querySelector('main');
      const card = document.querySelector('#communities').getBoundingClientRect();
      return {right:card.right, expected:document.documentElement.clientWidth-parseFloat(getComputedStyle(main).paddingRight),
        overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth};
    });
    assert.ok(Math.abs(layout.right-layout.expected)<2, `Content must fill the available width at ${width}px`);
    assert.equal(layout.overflow,false, `Overflow at ${width}px: ${JSON.stringify(layout)}`);
    const heights = await page.evaluate(() => ['.community-table-wrap','#logs'].map(selector => document.querySelector(selector).getBoundingClientRect().height));
    assert.equal(heights[0],heights[1], `Community and log table heights must match at ${width}px`);

  }
  await page.setViewportSize(originalSize);

  assert.equal(await page.getByRole('heading', {name:'AI replies', exact:true}).isVisible(), false);
  assert.equal(await page.getByRole('heading', {name:'Preferences', exact:true}).isVisible(), false);
  assert.equal(await page.getByRole('heading', {name:'Logs', exact:true}).isVisible(), true);
  assert.equal(await page.locator('#uptime').textContent(), '00:00:00');
  assert.equal(await page.locator('.run-card, #start, #stop').count(), 0);
  assert.equal(await page.getByText('Local instance', {exact:true}).count(), 0);
  assert.equal(await page.locator('aside button').count(), 1);
  const initial = await page.evaluate(() => window.morsbot.state());
  const communityState={...initial,communities:[
    {id:'b',name:'Beta',online:false,history:{total:10,error:2,warn:1,buckets:[]}},
    {id:'a',name:'Alpha',online:true,history:{total:10,error:0,warn:1,buckets:[]}},
    {id:'c',name:'Clean',online:true,history:{total:5,error:0,warn:0,buckets:[]}}
  ],pendingCommunity:{name:'Pending',pending:true,status:'Awaiting approval'}};
  const sendCommunities=state=>app.evaluate(({BrowserWindow}, value)=>BrowserWindow.getAllWindows()[0].webContents.send('morsbot:state',value),state);
  await sendCommunities(communityState);
  const names=()=>page.locator('#community-list .community-identity b').allTextContents();
  await page.locator('#community-list .community-row').nth(3).waitFor();
  assert.deepEqual(await names(),['Alpha','Beta','Clean','Pending']);
  await page.getByRole('button',{name:'Sort communities by community',exact:true}).click();
  assert.deepEqual(await names(),['Pending','Clean','Beta','Alpha']);
  await page.getByRole('button',{name:'Sort communities by past 24 hours',exact:true}).click();
  assert.deepEqual(await names(),['Pending','Clean','Alpha','Beta']);
  await page.getByRole('button',{name:'Sort communities by past 24 hours',exact:true}).click();
  assert.deepEqual(await names(),['Beta','Alpha','Clean','Pending']);
  await page.getByRole('button',{name:'Remove Beta',exact:true}).click();
  assert.equal(await page.locator('#remove-description').textContent(),'Beta');
  await page.locator('#cancel-remove').click();
  const communityFilter=async(key,value)=>{
    const label={name:'community',status:'status',history:'past 24 hours'}[key];
    await page.getByRole('button',{name:`Filter communities by ${label}`,exact:true}).click();
    if(key==='name') await page.locator('#community-name-filter').fill(value);
    else await page.locator(`#community-${key}-filter`).selectOption(value);
    await page.locator('#community-filter-panel').getByRole('button',{name:'Apply',exact:true}).click();
  };
  await communityFilter('name',' AL ');
  assert.deepEqual(await names(),['Alpha']);
  await communityFilter('status','offline');
  assert.equal(await page.getByText('No communities match these filters.',{exact:true}).isVisible(),true);
  await communityFilter('name','');
  assert.deepEqual(await names(),['Beta']);
  await sendCommunities(communityState);
  assert.deepEqual(await names(),['Beta']);
  await communityFilter('status','pending');
  assert.deepEqual(await names(),['Pending']);
  await communityFilter('status','');
  for(const [value,expected] of [['error',['Beta']],['warn',['Beta','Alpha']],['clean',['Clean']],['empty',['Pending']]]) {
    await communityFilter('history',value); assert.deepEqual(await names(),expected);
  }
  await page.getByRole('button',{name:'Filter communities by past 24 hours',exact:true}).click();
  await page.locator('#community-filter-panel').getByRole('button',{name:'Clear',exact:true}).click();
  assert.equal((await names()).length,4);
  await page.getByRole('button',{name:'Sort communities by community',exact:true}).click();
  await sendCommunities(initial);

  await app.evaluate(({BrowserWindow}, state) => BrowserWindow.getAllWindows()[0].webContents.send('morsbot:state', {
    ...state, running:true, phase:'Awaiting approval', startedAt:Date.now() - 6000,
    pendingCommunity:{name:'New community', pending:true, status:'Awaiting approval'},
  }), initial);
  await page.locator('#community-list').getByText('Awaiting approval', {exact:true}).waitFor();
  assert.equal(await page.locator('table[aria-label=Communities] tbody tr td').count(), 4);
  assert.equal(await page.locator('#communities.card').count(), 0);
  assert.equal(await page.locator('aside #toggle-bot').textContent(), 'Stop bot');
  assert.equal(await page.locator('#bot-uptime').isVisible(), true);
  assert.notEqual(await page.locator('#uptime').textContent(), '00:00:00');
  await page.getByRole('link', {name:'Preferences', exact:true}).click();
  assert.equal(await page.locator('aside #toggle-bot').isVisible(), true);
  assert.equal(await page.locator('#bot-uptime').isVisible(), true);
  await app.evaluate(({BrowserWindow}, state) => BrowserWindow.getAllWindows()[0].webContents.send('morsbot:state', state), initial);
  await page.getByRole('button', {name:'Start bot', exact:true}).waitFor();
  assert.equal(await page.locator('#bot-uptime').isVisible(), false);
  await page.getByRole('link', {name:'Overview', exact:true}).click();

  assert.equal(await page.locator('#count').count(), 0);
  await app.evaluate(({BrowserWindow}, state) => BrowserWindow.getAllWindows()[0].webContents.send('morsbot:state', {
    ...state, communities:[{id:'a', name:'Garden community with a very long name that must remain on one line', history:{total:4,error:1,warn:1,buckets:Array.from({length:96}, (_, i) => ({start:1793577600+i*900,info:i===93?2:0,warn:i===94?1:0,error:i===95?1:0}))}}], logs:[{timestamp:1793664000, communityId:'a', level:'info', text:'Connected',module:'music',command:'music manage',invocationId:'test-invocation'}, {timestamp:1793664001, communityId:'a', level:'warn', text:'Retrying',module:'polls',command:'polls create'}, {timestamp:1793664002, level:'error', text:'Connection failed'}],
  }), initial);
  await page.locator('#log-rows .log-line').first().waitFor();
  assert.equal(await page.locator('.history-segment').count(), 96);
  assert.equal(await page.locator('.history-segment[data-status=empty]').count(), 93);
  assert.equal(await page.locator('.history-summary').count(), 0);
  assert.equal(await page.locator('.community-remove svg').count(), 1);
  const errorTooltip = await page.locator('.history-segment[data-status=error]').getAttribute('title');
  assert.match(errorTooltip, /\n1 log entry\nErrors: 1 \(100\.0%\)\nWarnings: 0 \(0\.0%\)$/);
  assert.doesNotMatch(errorTooltip, /epoch|1793663100|1793664000/);
  assert.equal(await page.locator('.history-segment[data-status=error]').getAttribute('aria-label'), errorTooltip);
  await page.locator('.history-segment[data-status=error]').focus();
  assert.deepEqual(await page.locator('#logs .log-sort').evaluateAll(nodes => nodes.map(n => n.firstChild.textContent)), ['Timestamp','Community','Level','Module','Command','Output']);
  const timeText = await page.locator('.log-time').first().textContent();
  assert.match(timeText, /^\d{4}-\d{2}-\d{2} (?:[1-9]|1[0-2]):\d{2}:\d{2} (?:AM|PM)$/);
  const expectedTime = await page.evaluate(() => {
    const d = new Date(1793664000 * 1000), p = n => String(n).padStart(2,'0');
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${d.getHours()%12||12}:${p(d.getMinutes())}:${p(d.getSeconds())} ${d.getHours()<12?'AM':'PM'}`;
  });
  assert.equal(timeText, expectedTime);
  const communityLabel = page.locator('.log-community-name').first();
  assert.equal(await communityLabel.evaluate(node => getComputedStyle(node).whiteSpace), 'nowrap');
  assert.equal(await communityLabel.evaluate(node => getComputedStyle(node).textOverflow), 'ellipsis');
  assert.ok(await communityLabel.evaluate(node => node.scrollWidth > node.clientWidth));
  assert.equal(await page.locator('.log-community').first().getAttribute('title'), await communityLabel.textContent());
  assert.equal(await page.locator('#log-rows .log-line').last().locator('td').nth(1).textContent(), '-');
  await mkdir(path.join(root, 'test-results'), {recursive:true});
  await page.screenshot({path:path.join(root, 'test-results/desktop-readable-logs.png'), fullPage:true});
  const openFilter = key => page.getByRole('button', {name:`Filter ${key}`, exact:true}).click();
  const apply = () => page.locator('#log-filter-panel').getByRole('button', {name:'Apply', exact:true}).click();
  const clear = async key => {await openFilter(key); await page.getByRole('button', {name:'Clear', exact:true}).click();};
  assert.equal(await page.locator('.log-attribution').first().textContent(), 'music');
  assert.equal(await page.locator('.log-attribution').nth(1).textContent(), '/music manage');
  assert.match(await page.locator('.log-attribution').nth(1).getAttribute('title'), /test-invocation/);
  for(const [key,term] of [['module','music'],['command','polls create']]) {
    await openFilter(key); await page.locator(`#log-${key}-filter`).fill(term); await apply();
    assert.equal(await page.locator('#log-rows .log-line').count(),1);
    await clear(key);
    await page.getByRole('button',{name:`Sort by ${key}`,exact:true}).click();
    assert.equal(await page.locator(`[data-log-column=${key}]`).getAttribute('aria-sort'),'ascending');
  }
  await page.getByRole('button',{name:'Sort by timestamp',exact:true}).click();

  const outputs = () => page.locator('.log-output').allTextContents();
  await openFilter('level'); await page.getByLabel('Level', {exact:true}).selectOption('error'); await apply();
  assert.deepEqual(await outputs(), ['Connection failed']);
  assert.equal(await page.locator('[data-filter=level]').getAttribute('data-active'), 'true');
  await openFilter('level'); await page.getByLabel('Level', {exact:true}).selectOption('warn'); await apply();
  assert.deepEqual(await outputs(), ['Retrying']);
  await openFilter('community'); await page.getByLabel('Community', {exact:true}).selectOption('bot'); await apply();
  assert.equal(await page.locator('.log-line').count(), 0);
  await clear('level'); assert.deepEqual(await outputs(), ['Connection failed']);
  await clear('community');
  await openFilter('output'); await page.getByLabel('Output contains').fill('CONNECT'); await apply();
  assert.deepEqual(await outputs(), ['Connected','Connection failed']);
  await clear('output');
  await page.getByRole('button', {name:'Sort by timestamp', exact:true}).click();
  assert.deepEqual(await outputs(), ['Connection failed','Retrying','Connected']);
  assert.equal(await page.locator('[data-log-column=timestamp]').getAttribute('aria-sort'), 'descending');
  await page.getByRole('button', {name:'Sort by level', exact:true}).click();
  assert.deepEqual(await outputs(), ['Connected','Retrying','Connection failed']);
  assert.equal(await page.getByLabel('Follow', {exact:true}).count(), 0);
  await page.getByRole('button', {name:'Sort by level', exact:true}).click();
  assert.deepEqual(await outputs(), ['Connection failed','Retrying','Connected']);
  await page.getByRole('button', {name:'Sort by community', exact:true}).click();
  assert.equal((await outputs())[0], 'Connection failed');
  await page.getByRole('button', {name:'Sort by output', exact:true}).click();
  assert.deepEqual(await outputs(), ['Connected','Connection failed','Retrying']);
  await openFilter('timestamp');
  const from = await page.evaluate(() => {
    const d = new Date(1793664001*1000); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,19);
  });
  await page.getByLabel('From (local time)').fill(from); await page.getByLabel('To (local time)').fill(from); await apply();
  assert.deepEqual(await outputs(), ['Retrying']);
  await clear('timestamp');
  await openFilter('output'); await page.getByLabel('Output contains').fill('should not apply'); await page.keyboard.press('Escape');
  assert.equal(await page.locator('.log-line').count(), 3);
  await openFilter('level');
  await page.screenshot({path:path.join(root, 'test-results/desktop-header-filters.png'), fullPage:true});
  await page.keyboard.press('Escape');
  // Exercise real scrolling and incoming IPC updates with enough rows to overflow.
  await page.getByRole('button', {name:'Sort by timestamp', exact:true}).click();
  const publishRows = count => app.evaluate(({BrowserWindow}, {state,count}) => BrowserWindow.getAllWindows()[0].webContents.send('morsbot:state', {
    ...state, logs:Array.from({length:count}, (_, i) => ({timestamp:1793664000+i,level:'info',text:`Entry ${i}`})),
  }), {state:initial,count});
  await publishRows(40);
  await page.locator('#logs').evaluate(node => {node.scrollTop = node.scrollHeight;});
  await page.waitForTimeout(50);
  await publishRows(41);
  await page.waitForFunction(() => {const n=document.getElementById('logs'); return n.scrollHeight-n.clientHeight-n.scrollTop < 3;});
  await page.locator('#logs').evaluate(node => {node.scrollTop = 80;});
  await page.waitForTimeout(50);
  const paused = await page.locator('#logs').evaluate(node => node.scrollTop);
  await publishRows(42);
  assert.equal(await page.locator('#logs').evaluate(node => node.scrollTop), paused);
  await page.locator('#logs').evaluate(node => {node.scrollTop = node.scrollHeight;});
  await page.waitForTimeout(50);
  await publishRows(43);
  await page.waitForFunction(() => {const n=document.getElementById('logs'); return n.scrollHeight-n.clientHeight-n.scrollTop < 3;});
  assert.equal(await page.getByRole('link', {name:'Metrics', exact:true}).count(), 0);
  await page.getByRole('heading', {name:'Metrics', exact:true}).waitFor();
  assert.equal(await page.locator('#metrics canvas').count(), 6);
  assert.equal(await page.evaluate(() => Object.keys(Chart.instances).length), 6);
  assert.equal(await page.locator('#metrics-period, #metrics > .card-heading .pill').count(), 0);
  assert.equal(await page.getByRole('link', {name:'AI replies',exact:true}).count(),0);
  assert.equal(await page.getByRole('link', {name:'Music',exact:true}).count(),0);
  await page.getByRole('link', {name:'Preferences', exact:true}).click();
  await page.getByRole('heading', {name:'Preferences',exact:true,level:2}).waitFor();
  await page.getByRole('link', {name:'Overview', exact:true}).click();
  assert.equal(await page.locator('aside #toggle-bot').textContent(), 'Start bot');
  assert.equal(await page.locator('#bot-uptime').isVisible(), false);
  // Starting with no community is exercised against a disposable server in
  // desktop-idle.acceptance.mjs; this UI-only test does not connect an account.
  assert.equal(await page.getByRole('button', {name:'Start bot', exact:true}).isEnabled(),true);
  assert.equal(await page.getByLabel('Community invite').isVisible(), false);
  await page.getByRole('button', {name:'Add community', exact:true}).click();
  await page.getByLabel('Community invite').fill('not-an-invite');
  await page.getByRole('button', {name:'Join community', exact:true}).click();
  await page.getByRole('alert').filter({hasText:'valid Pulchra invite'}).waitFor();
  await page.getByRole('dialog', {name:'Add community'}).getByRole('button', {name:'Cancel', exact:true}).click();
  await page.getByRole('button', {name:'Add community', exact:true}).click();
  assert.equal(await page.getByLabel('Community invite').inputValue(), '');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByLabel('Community invite').isVisible(), false);
  await page.getByRole('link', {name:'Preferences', exact:true}).click();
  await page.getByLabel('Start bot when Morsbot opens').check();
  await page.getByRole('button', {name:'Save preferences'}).click();
  await page.getByRole('status').filter({hasText:'Preferences saved'}).waitFor();
  await page.getByRole('link',{name:'Modules',exact:true}).click();
  await page.getByRole('switch',{name:'Enable Music',exact:true}).uncheck();
  await page.locator('.module-expand').filter({hasText:'Bot commands'}).evaluate(button=>{if(button.getAttribute('aria-expanded')==='false') button.click();});
  await page.getByRole('switch',{name:'Enable /morsbot clear',exact:true}).uncheck();
  assert.equal(await page.locator('[data-module-id="games"] .module-expand').count(),0);
  assert.equal(await page.locator('.module-child[data-command-name="games"]').count(),0);
  assert.equal(await page.locator('.module-child small').count(),0);
  assert.equal(await page.getByRole('switch',{name:'Enable Games',exact:true}).count(),1);
  const moduleNames=()=>page.locator('.module-row .module-name').allTextContents();
  const filterModules=async(key,value)=>{
    await page.getByRole('button',{name:`Filter modules by ${key}`,exact:true}).click();
    if(key==='name') await page.locator('#module-name-filter').fill(value); else await page.locator('#module-status-filter').selectOption(value);
    await page.locator('#module-filter-panel').getByRole('button',{name:'Apply',exact:true}).click();
  };
  await page.getByRole('button',{name:'Sort modules by commands',exact:true}).click();
  const commandCounts = () => page.locator('.module-row').evaluateAll(rows => rows.map(row => Number(row.cells[1].textContent)));
  const catalogCounts = [...Map.groupBy(initial.moduleCatalog, command => command.module).values()].map(commands => commands.length);
  assert.deepEqual(await commandCounts(), catalogCounts.toSorted((a,b)=>a-b));
  await page.getByRole('button',{name:'Sort modules by commands',exact:true}).click();
  assert.deepEqual(await commandCounts(), catalogCounts.toSorted((a,b)=>b-a));
  await filterModules('status','disabled');
  assert.equal((await moduleNames()).length,1); assert.match((await moduleNames())[0],/Music/);
  await filterModules('name','missing module');
  assert.equal(await page.getByText('No modules match these filters.',{exact:true}).isVisible(),true);
  await filterModules('status',''); await filterModules('name','clear');
  assert.equal((await moduleNames()).length,1); assert.match((await moduleNames())[0],/Bot commands/);
  assert.equal(await page.getByRole('switch',{name:'Enable /morsbot clear',exact:true}).isChecked(),false);
  await filterModules('name','');
  const metricState=await page.evaluate(()=>window.morsbot.state());
  metricState.moduleMetrics={...metricState.moduleMetrics,music:{invocations:50,errorRate:10,warnRate:5,latencyMs:null},games:{invocations:10,errorRate:20,warnRate:10,latencyMs:200},morsbot:{invocations:20,errorRate:0,warnRate:0,latencyMs:50}};
  metricState.commandMetrics={...metricState.commandMetrics,games:metricState.moduleMetrics.games,'morsbot clear':{invocations:20,errorRate:0,warnRate:0,latencyMs:500}};
  await app.evaluate(({BrowserWindow},state)=>BrowserWindow.getAllWindows()[0].webContents.send('morsbot:state',state),metricState);
  assert.equal(await page.locator('[data-module-id="games"] [data-metric="latencyMs"]').textContent(),'200.0 ms');
  assert.equal(await page.locator('[data-module-id="music"] [data-metric="latencyMs"]').textContent(),'\u2014');
  assert.equal(await page.getByRole('switch',{name:'Enable Music',exact:true}).isChecked(),false);
  await page.getByRole('button',{name:'Sort modules by invocations',exact:true}).click();
  await page.getByRole('button',{name:'Sort modules by invocations',exact:true}).click();
  assert.match((await moduleNames())[0],/Music/);
  async function metricFilter(key,min='',max='',presence='') {
    await page.getByRole('button',{name:`Filter modules by ${key}`,exact:true}).click();
    await page.locator('#module-metric-min').fill(min);await page.locator('#module-metric-max').fill(max);await page.locator('#module-metric-presence').selectOption(presence);
    await page.locator('#module-filter-panel').getByRole('button',{name:'Apply',exact:true}).click();
  }
  await metricFilter('invocations','15');assert.equal((await moduleNames()).length,2);
  await metricFilter('errorRate','5');assert.equal((await moduleNames()).length,1);assert.match((await moduleNames())[0],/Music/);
  await metricFilter('errorRate');await metricFilter('invocations');
  await metricFilter('latencyMs','100');assert.equal((await moduleNames()).length,2);
  await page.locator('.module-expand').filter({hasText:'Bot commands'}).evaluate(button=>{if(button.getAttribute('aria-expanded')==='false') button.click();});
  assert.equal(await page.locator('[data-command-name="morsbot clear"] [data-metric="latencyMs"]').textContent(),'500.0 ms');
  assert.equal(await page.getByRole('switch',{name:'Enable /morsbot clear',exact:true}).isChecked(),false);
  await metricFilter('latencyMs','','','missing');assert.ok(!(await moduleNames()).some(name=>name.includes('Games')));
  await metricFilter('latencyMs');
  await filterModules('name','clear');
  const refreshState=await page.evaluate(()=>window.morsbot.state());
  await app.evaluate(({BrowserWindow},state)=>BrowserWindow.getAllWindows()[0].webContents.send('morsbot:state',state),refreshState);
  assert.equal(await page.getByRole('switch',{name:'Enable /morsbot clear',exact:true}).isChecked(),false);
  await page.getByRole('button',{name:'Save changes',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Module controls applied'}).waitFor();
  assert.deepEqual((await page.evaluate(()=>window.morsbot.state())).controls,{disabledModules:['music'],disabledCommands:['morsbot clear']});
  await filterModules('name','');
  await page.getByRole('button',{name:'Sort modules by name',exact:true}).click();
  const alignment=await page.locator('.module-status').evaluateAll(rows=>rows.every(row=>{const r=row.getBoundingClientRect(), c=row.querySelector('input').getBoundingClientRect();return Math.abs(r.right-c.right)<1 && Math.abs((r.top+r.bottom-c.top-c.bottom)/2)<1;}));
  assert.equal(alignment,true,'Module switches align on the right and are vertically centered');
  await page.locator('.module-expand').filter({hasText:'Bot commands'}).evaluate(button=>{if(button.getAttribute('aria-expanded')==='false') button.click();});
  await page.screenshot({path:path.join(root,'test-results/desktop-modules.png'),fullPage:true});
  await app.close(); app = undefined;
  page = await launch();
  await page.getByRole('link',{name:'Modules',exact:true}).click();
  assert.equal(await page.getByRole('switch',{name:'Enable Music',exact:true}).isChecked(),false);
  await page.locator('.module-expand').filter({hasText:'Bot commands'}).evaluate(button=>{if(button.getAttribute('aria-expanded')==='false') button.click();});
  assert.equal(await page.getByRole('switch',{name:'Enable /morsbot clear',exact:true}).isChecked(),false);

  await page.getByRole('link', {name:'Preferences', exact:true}).click();
  assert.equal(await page.getByLabel('Start bot when Morsbot opens').isChecked(), true);
  await page.getByRole('button', {name:'Reset Morsbot', exact:true}).click();
  await page.getByLabel('Type RESET to confirm').fill('RESET');
  await page.getByRole('button', {name:'Erase local bot data', exact:true}).click();
  await page.getByRole('status').filter({hasText:'Reset complete'}).waitFor();
  await page.getByRole('link', {name:'Overview', exact:true}).click();
  assert.equal(await page.locator('aside #toggle-bot').textContent(), 'Start bot');
  assert.equal(await page.locator('#bot-uptime').isVisible(), false);
  await assert.rejects(access(path.join(directory, 'account/connection.json')), {code:'ENOENT'});
  await mkdir(path.join(root, 'test-results'), {recursive:true});
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({path:path.join(root, 'test-results/desktop.png'), fullPage:true});
});
