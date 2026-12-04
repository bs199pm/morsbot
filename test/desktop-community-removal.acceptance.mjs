import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash, randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {_electron as electron} from 'playwright-core';
import {startHost} from '@pulchra/standard-library';

const root = fileURLToPath(new URL('../', import.meta.url));
for(const deleted of [true, false]) test(`Remove community clears an offline card with ${deleted ? 'deleted' : 'intact'} native profile data${deleted ? '' : ' and the same bot can join again'}`, {timeout:90000}, async t => {
  await mkdir(path.join(root, '.test-output'), {recursive:true});
  const directory = await mkdtemp(path.join(root, '.test-output/community-removal-'));
  const accountRoot = path.join(directory, 'account');
  const service = `org.pulchra.desktop.system-test.${createHash('sha256').update(accountRoot.toLowerCase()).digest('hex').slice(0,32)}`;
  let host, owner, app;
  const ownerService = service + '.owner';
  const nextOwnerService = service + '.next-owner';
  t.after(async () => {
    await app?.close(); await host?.stop(); await owner?.stop();
    const options = {encoding:'utf8', windowsHide:true, timeout:15000};
    for(const line of execFileSync('cmdkey.exe', ['/list'], options).split(/\r?\n/)) {
      const target = /^\s*Target:\s*(.+)$/.exec(line)?.[1].trim();
      if([service,ownerService,nextOwnerService].some(service => target?.endsWith('.' + service))) execFileSync('cmdkey.exe', [`/delete:${target}`], options);
    }
    await rm(directory, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  });
  const account = {username:'removal-' + randomBytes(8).toString('hex'), passphrase:'Test!9' + randomBytes(24).toString('hex')};
  if(!deleted) {
    owner = await startHost({authentication:{kind:'user', ...account}, consent:true, community_access:true,
      create_community:{display_name:'Deleted community', visibility:'private'}},
      {dataRoot:path.join(directory, 'owner'), credentialService:ownerService, listenerPort:59430, signal:t.signal, log:()=>{}});
    const invites = await owner.client.community.invites({kind:'create', use_limit:1, approval_mode:'approval_required'});
    const invite = invites.items[0];
    account.username = 'bot-' + randomBytes(8).toString('hex');
    const starting = startHost({authentication:{kind:'bot', ...account}, consent:true, community_access:true, invite_uri:invite.invite_uri},
      {dataRoot:accountRoot, credentialService:service, listenerPort:59420, signal:t.signal, log:()=>{}});
    // Observe admission before approving; do not require commands or metrics.
    const approved = (async () => {
      const deadline = Date.now() + 30000;
      while(Date.now() < deadline) {
        const joins = await owner.client.community.joins({kind:'list'});
        const row = joins.rows.find(row => row.username === account.username);
        if(row) return owner.client.community.joins({kind:'review', host_device:row.host_device, request_id:row.request_id,
          identity_id:row.identity_id, device_id:row.device_id, approve:true});
        await delay(200);
      }
      throw new Error('Bot did not request admission.');
    })();
    [host] = await Promise.all([starting, approved]);
    await owner.stop(); owner = null;
    await rm(path.join(directory, 'owner'), {recursive:true, force:true});
  } else host = await startHost({authentication:{kind:'user', ...account}, consent:true, community_access:true,
    create_community:{display_name:'Deleted community', visibility:'private'}},
    {dataRoot:accountRoot, credentialService:service, listenerPort:59420, signal:t.signal, log:(message)=>t.diagnostic(message)});
  const id = host.client.communityId, nativeId = host.communityId;
  await host.stop(); host = null;
  await writeFile(path.join(accountRoot, 'account.json'), JSON.stringify({version:1,...account}));
  await writeFile(path.join(accountRoot, 'connection.json'), JSON.stringify({username:account.username, community_id:nativeId}));
  await writeFile(path.join(directory, 'preferences.json'), JSON.stringify({autoStart:false, communities:[{id, name:'Deleted community'}]}));
  if(deleted) {
    const profile = path.join(accountRoot, 'native/Pulchra/communities', nativeId);
    await rm(profile, {recursive:true});
    await mkdir(profile);
  }
  const env = {...process.env, MORSBOT_DESKTOP_DATA_ROOT:directory, PULCHRA_HOST_LISTENER_PORT:'60600'}; delete env.ELECTRON_RUN_AS_NODE;
  const launch = async () => {
    app = await electron.launch({executablePath:process.env.MORSBOT_TEST_EXE || createRequire(import.meta.url)('electron'),
      args:process.env.MORSBOT_TEST_EXE ? [] : [path.join(root, 'desktop/main.mjs')], env});
    return app.firstWindow();
  };
  const page = await launch();
  await page.getByRole('button', {name:'Remove Deleted community', exact:true}).click();
  await page.getByRole('button', {name:'Remove community', exact:true}).click();
  await page.waitForFunction(() => document.getElementById('notice').textContent.includes('Community removed.') || !document.getElementById('error').hidden);
  assert.equal(await page.getByRole('alert').isVisible(), false, await page.locator('#error').textContent());
  assert.equal((await page.evaluate(() => window.morsbot.state())).communities.length, 0);
  await assert.rejects(readFile(path.join(accountRoot, 'connection.json')), {code:'ENOENT'});
  await app.close(); app = null;
  const reopened = await launch();
  await reopened.getByRole('heading', {name:'Overview'}).waitFor();
  assert.equal((await reopened.evaluate(() => window.morsbot.state())).communities.length, 0);
  if(!deleted) {
    owner = await startHost({authentication:{kind:'user', username:'next-owner-' + randomBytes(8).toString('hex'),
      passphrase:'Test!9' + randomBytes(24).toString('hex')}, consent:true, community_access:true,
      create_community:{display_name:'Next community', visibility:'private'}},
      {dataRoot:path.join(directory, 'next-owner'), credentialService:nextOwnerService, listenerPort:59430, signal:t.signal, log:()=>{}});
    const invites = await owner.client.community.invites({kind:'create', use_limit:1, approval_mode:'approval_required'});
    await reopened.evaluate(()=>window.morsbot.modules({disabledModules:['morsreply'],disabledCommands:[]}));
    await reopened.getByRole('button', {name:'Add community', exact:true}).click();
    await reopened.getByLabel('Community invite').fill(invites.items[0].invite_uri);
    await reopened.getByRole('button', {name:'Join community', exact:true}).click();
    let request;
    const deadline = Date.now() + 15000;
    while(Date.now() < deadline) {
      const state = await reopened.evaluate(() => window.morsbot.state());
      assert.notEqual(state.phase, 'Error', state.logs.slice(-8).map(row=>row.text).join('\n'));
      request = (await owner.client.community.joins({kind:'list'})).rows.find(row=>row.username === account.username);
      if(request) break;
      await delay(200);
    }
    assert.ok(request, 'Leaving the last community must allow this same bot account to request admission again.');
    await owner.client.community.joins({kind:'review', host_device:request.host_device, request_id:request.request_id,
      identity_id:request.identity_id, device_id:request.device_id, approve:true});
    await reopened.waitForFunction(async () => (await window.morsbot.state()).phase === 'Running', null, {timeout:30000});
    assert.equal(JSON.parse(await readFile(path.join(accountRoot, 'account.json'), 'utf8')).username, account.username);
    await reopened.getByRole('button', {name:'Stop bot', exact:true}).click();
    await reopened.waitForFunction(()=>document.getElementById('toggle-bot').textContent==='Start bot');
  }
});


