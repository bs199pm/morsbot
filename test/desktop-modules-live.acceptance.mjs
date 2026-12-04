import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtemp, readFile, rm, mkdir, writeFile} from 'node:fs/promises';
import {createHash, randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {_electron as electron} from 'playwright-core';
import {startHost} from '@pulchra/standard-library';

const root = fileURLToPath(new URL('../', import.meta.url));
// Native startup permits six minutes for peer reconnect backoff and authority
// synchronization. Allow startup overhead, for both admission and reconnect.
const connectionTimeout = 390000;
test('module controls apply live and Profile edits survive reconnect in a real community', {timeout:900000}, async t => {
  await mkdir(path.join(root, '.test-output'), {recursive:true});
  const directory = await mkdtemp(path.join(root, '.test-output/desktop-live-'));
  let app, owner;
  const ownerDiagnostics = [];
  const ownerService = `org.pulchra.morsbot.acceptance.${randomBytes(12).toString('hex')}`;
  t.after(async () => {
    if(app) {
      try {
        const window = await app.firstWindow();
        const state = await window.evaluate(() => window.morsbot.state());
        await mkdir(path.join(root, 'test-results'), {recursive:true});
        await writeFile(path.join(root, 'test-results/desktop-live.json'), JSON.stringify(state, null, 2));
      } catch {}
      await app.close();
    }
    await owner?.stop();
    const namespace = '.org.pulchra.desktop.system-test.' + createHash('sha256').update(path.join(directory, 'account').toLowerCase()).digest('hex').slice(0, 32);
    const options = {encoding:'utf8', windowsHide:true, timeout:15000};
    for(const line of execFileSync('cmdkey.exe', ['/list'], options).split(/\r?\n/)) {
      const target = /^\s*Target:\s*(.+)$/.exec(line)?.[1].trim();
      if(target?.endsWith(namespace) || target?.endsWith('.' + ownerService)) execFileSync('cmdkey.exe', [`/delete:${target}`], options);
    }
    await rm(directory, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  });
  owner = await startHost({authentication:{kind:'user', username:'desktop-test-owner', passphrase:'Test!9' + randomBytes(24).toString('hex')},
    consent:true, community_access:true, create_community:{display_name:'Morsbot desktop acceptance', visibility:'private'}},
    {...(process.env.PULCHRA_TEST_HOST ? {binary:path.resolve(process.env.PULCHRA_TEST_HOST)} : {}),
      dataRoot:path.join(directory, 'owner'), credentialService:ownerService, listenerPort:59300, signal:t.signal,
      log:message => {ownerDiagnostics.push(message); if(ownerDiagnostics.length > 30) ownerDiagnostics.shift();}});
  t.diagnostic('Disposable owner ready.');
  const before = await owner.client.community.invites({kind:'list'});
  // Newly created native owners can briefly reject invite creation while their
  // genesis policy initializes. Reconcile the list before a bounded retry; do
  // not replay uncertain writes or change permissions to make the test pass.
  let invite;
  for(let attempt = 0; attempt < 5 && !invite; attempt++) {
    let page;
    try {page = await owner.client.community.invites({kind:'create', use_limit:1, approval_mode:'approval_required'});}
    catch(error) {
      if(error.status !== 403 || attempt === 4) throw error;
      await delay(500);
      page = await owner.client.community.invites({kind:'list'});
    }
    invite = page.items.find(item => !before.items.some(old => old.invite_id === item.invite_id));
  }
  assert.ok(invite);
  const branding = await owner.client.community.branding({kind:'get'});
  await owner.client.community.branding({kind:'update', expected_revision:branding.revision,
    name:branding.name, description:branding.description, banner:{kind:'keep'},
    icon:{kind:'replace', content_base64:(await readFile(path.join(root, 'assets/avatar.jpg'))).toString('base64')}});
  // A disposable account must not share the installed bot's listener range.
  const env = {...process.env, MORSBOT_DESKTOP_DATA_ROOT:directory, PULCHRA_HOST_LISTENER_PORT:'60400'}; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({executablePath:process.env.MORSBOT_TEST_EXE || createRequire(import.meta.url)('electron'),
    args:process.env.MORSBOT_TEST_EXE ? [] : [path.join(root, 'desktop/main.mjs')], env});
  const window = await app.firstWindow(); window.setDefaultTimeout(30000);
  const waitForRunning = async () => {
    for(let attempt = 0; attempt < 2; attempt++) {
      // In packaged Electron, Playwright can resolve an async browser predicate
      // to false immediately. Poll the IPC result in Node instead.
      const deadline = Date.now() + connectionTimeout;
      let state;
      for (;;) {
        state = await window.evaluate(() => window.morsbot.state());
        if(state.phase === 'Running' || (!state.running && !state.busy && ['Stopped', 'Error'].includes(state.phase))
          || state.logs.some(row => /node (datagram|stream) listener failed/.test(row.text))) break;
        if(Date.now() >= deadline) {
          t.diagnostic('Owner native diagnostics: ' + JSON.stringify(ownerDiagnostics));
          assert.fail(`Timed out waiting for Running; phase=${state.phase}\n${state.logs.map(row => row.text).join('\n')}`);
        }
        await delay(250);
      }
      if(state.phase === 'Running') {
        await window.locator('#community-list .pill').filter({hasText:'ONLINE'}).first().waitFor({state:'attached'});
        return;
      }
      const details = state.logs.map(line => line.text).join('\n');
      assert.ok(attempt === 0 && details.includes('Host API returned 403'), `Bot phase: ${state.phase}\n${details}`);
      t.diagnostic('Fresh native authority rejected startup; exercising the Start bot recovery action with its saved account.');
      await window.getByRole('button', {name:'Start bot', exact:true}).click();
    }
    assert.fail('Bot did not recover after one explicit Start bot retry.');
  };
  await window.evaluate(()=>window.morsbot.modules({disabledModules:['morsreply'],disabledCommands:[]}));
  await window.getByRole('button', {name:'Add community', exact:true}).click();
  await window.getByLabel('Community invite').fill(invite.invite_uri);
  await window.getByRole('button', {name:'Join community', exact:true}).click();
  let row; const deadline = Date.now() + 45000;
  while(!row && Date.now() < deadline) {
    const joins = await owner.client.community.joins({kind:'list'});
    row = joins.rows.find(item => item.username.startsWith('bot-'));
    if(!row) {
      const state = await window.evaluate(() => window.morsbot.state());
      assert.notEqual(state.phase, 'Error', state.logs.map(l => l.text).join('\n'));
      await delay(200);
    }
  }
  assert.ok(row, 'The desktop bot must send an actual join request.');
  await window.locator('#community-list').getByText('Awaiting approval', {exact:true}).waitFor();
  await window.locator('#community-list').getByText('Morsbot desktop acceptance', {exact:true}).waitFor({timeout:3000});
  await window.locator('#community-list .community-avatar img').waitFor({timeout:3000});
  await window.waitForFunction(() => document.querySelector('#community-list .community-avatar img')?.naturalWidth > 0, null, {timeout:3000});
  assert.equal(await window.locator('aside #toggle-bot').textContent(), 'Stop bot');
  assert.equal((await window.evaluate(() => window.morsbot.state())).ai.running, false);
  await window.waitForFunction(() => document.getElementById('uptime').textContent !== '00:00:00');
  t.diagnostic('Desktop join request received.');
  t.diagnostic(`Reconnect dialer: ${owner.client.authorId < row.identity_id ? 'owner' : 'bot'}.`);
  await owner.client.community.joins({kind:'review', host_device:row.host_device, request_id:row.request_id,
    identity_id:row.identity_id, device_id:row.device_id, approve:true});
  const renewalDeadline = Date.now() + 30000;
  while(Date.now() < renewalDeadline) {
    try {await owner.client.getSession();}
    catch(error) {if(error.status !== 401) throw error; await owner.renewCredential(); break;}
    await delay(100);
  }
  await waitForRunning();
  t.diagnostic('Desktop bot running.');
  const healthySince = Math.ceil(Date.now() / 1000) + 5;
  const beforeState=await window.evaluate(()=>window.morsbot.state());
  async function catalogMatches(expected) {
    const deadline=Date.now()+20000;
    let names=[];
    do {
      const catalog=await owner.client.command.request({kind:'catalog',channel_id:row.bot_channel});
      names=catalog.rows.flatMap(row=>row.action?.commands ?? row.commands ?? []).map(command=>command.name);
      if(expected(names)) return;
      await delay(200);
    } while(Date.now()<deadline);
    assert.fail('Unexpected live catalog: '+JSON.stringify(names));
  }
  await catalogMatches(names=>names.includes('games') && names.includes('morsbot clear'));
  await window.getByRole('link',{name:'Modules',exact:true}).click();
  await window.getByRole('switch',{name:'Enable Games',exact:true}).uncheck();
  await window.locator('.module-expand').filter({hasText:'Bot commands'}).evaluate(button=>{if(button.getAttribute('aria-expanded')==='false') button.click();});
  await window.getByRole('switch',{name:'Enable /morsbot clear',exact:true}).uncheck();
  await window.getByRole('button',{name:'Save changes',exact:true}).click();
  await window.getByRole('status').filter({hasText:'Module controls applied'}).waitFor();
  await catalogMatches(names=>!names.includes('games') && !names.includes('morsbot clear') && names.includes('morsbot restart'));
  assert.equal((await window.evaluate(()=>window.morsbot.state())).startedAt,beforeState.startedAt);
  await window.getByRole('switch',{name:'Enable Games',exact:true}).check();
  await window.locator('.module-expand').filter({hasText:'Bot commands'}).evaluate(button=>{if(button.getAttribute('aria-expanded')==='false') button.click();});
  await window.getByRole('switch',{name:'Enable /morsbot clear',exact:true}).check();
  await window.getByRole('button',{name:'Save changes',exact:true}).click();
  await window.waitForFunction(async()=>!(await window.morsbot.state()).busy);
  await catalogMatches(names=>names.includes('games') && names.includes('morsbot clear'));
  await delay(Math.max(0, (healthySince + 10) * 1000 - Date.now()));
  const afterState=await window.evaluate(()=>window.morsbot.state());
  assert.equal(afterState.startedAt,beforeState.startedAt);
  assert.equal(afterState.ai.running,false);
  const nativeFailures = afterState.logs.filter(entry => entry.source === 'native'
    && entry.level === 'error' && entry.timestamp >= healthySince);
  assert.deepEqual(nativeFailures, [], 'The connected desktop bot must remain free of recurring native errors.');
  t.diagnostic('Both catalog updates succeeded; bot uptime was uninterrupted and disabled AI stayed stopped.');
  const avatarBefore = await owner.client.asset.get({kind:'describe', asset:{kind:'member_avatar', member_id:row.identity_id}});
  const picture = await app.evaluate(({nativeImage}) => nativeImage.createFromBitmap(Buffer.from([0,0,255,255]), {width:1,height:1}).toPNG().toString('base64'));
  const styleCode = 'pns3:AHoOdW5pZnJha3R1cmNvb2v-__4DAAAABQgCAiU__gE4rf7_V_7__QIDA_lzFiwDELmBLgPZRu9aVT_-AWg6_v8p7AoDA-xImR0DELmBJgOoVfdJ';
  await window.getByRole('link', {name:'Profile', exact:true}).click();
  await window.getByLabel('Display name', {exact:true}).fill('Morsbot profile acceptance');
  await window.getByLabel('Description', {exact:true}).fill('Updated through the Profile tab.');
  await window.getByLabel('Display name style', {exact:true}).fill(styleCode);
  await window.getByLabel('Profile picture', {exact:true}).setInputFiles({name:'red.png', mimeType:'image/png', buffer:Buffer.from(picture,'base64')});
  await window.getByRole('button', {name:'Save profile', exact:true}).click();
  await window.getByRole('status').filter({hasText:'Profile saved'}).waitFor();
  assert.equal((await window.evaluate(()=>window.morsbot.state())).startedAt,beforeState.startedAt,
    'Saving a profile must not restart the running bot');
  await waitForRunning();
  const verifyProfile = async () => {
    const deadline = Date.now()+45000;
    for (;;) {
      const member = await owner.client.member.get(row.identity_id);
      const avatar = await owner.client.asset.get({kind:'describe', asset:{kind:'member_avatar',member_id:row.identity_id}});
      if(member?.display_name === 'Morsbot profile acceptance' && member.description === 'Updated through the Profile tab.'
          && avatar && avatar.revision !== avatarBefore?.revision) break;
      if(Date.now() >= deadline) {
        const realtime = await owner.client.community.realtimeSnapshot();
        assert.fail(`Profile did not replicate: ${JSON.stringify({member,avatar,realtime})}`);
      }
      await delay(200);
    }
    const saved = (await window.evaluate(()=>window.morsbot.state())).profile;
    assert.equal(saved.styleCode, styleCode);
    assert.equal(saved.description, 'Updated through the Profile tab.');
  };
  await verifyProfile();
  assert.equal((await window.evaluate(()=>window.morsbot.state())).startedAt,beforeState.startedAt);
  t.diagnostic('Profile name and avatar replicated without restarting the bot.');
  await window.getByRole('button',{name:'Stop bot',exact:true}).click();
  await window.waitForFunction(()=>document.getElementById('toggle-bot').textContent==='Start bot');
  await window.getByRole('button',{name:'Start bot',exact:true}).click();
  await waitForRunning();
  await verifyProfile();
  t.diagnostic('Profile name and new avatar replicated to the owner and survived a second bot restart with the same identity.');
  await window.getByRole('button',{name:'Stop bot',exact:true}).click();
  await window.waitForFunction(()=>document.getElementById('toggle-bot').textContent==='Start bot');
});
