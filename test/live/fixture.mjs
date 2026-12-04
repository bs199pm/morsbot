// Disposable native peers for Morsbot game acceptance; adapted from the SDK live fixture.
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, writeFile, rm, rmdir} from 'node:fs/promises';
import {appendFileSync} from 'node:fs';
import {execFileSync, spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {startHost, startAccountHost, newOperationId, HostApiError} from '@pulchra/standard-library';

const repository = fileURLToPath(new URL('../../', import.meta.url));

export async function createFixture(t, {grantUserRole = true, includeUser = true, accountOwner = false, botPermissions = '131', onNativeLog = () => {}} = {}) {
  const base = process.env.PULCHRA_TEST_ROOT ?? path.join(repository, '.test-output', 'test-fixtures', 'live-games');
  await mkdir(base, {recursive: true});
  const root = await mkdtemp(path.join(base, 'run-'));
  const lifetime = new AbortController();
  const signal = AbortSignal.any([lifetime.signal, t.signal]);
  const sessions = new Set(), starts = new Set();
  const accounts = Object.fromEntries(['owner', 'bot', 'user'].map((name, index) => [name, {
    authentication: {kind: name === 'bot' ? 'bot' : 'user', username: `sdk-${name}`,
      passphrase: `Test!9${randomBytes(24).toString('hex')}`},
    dataRoot: path.join(root, name), listenerPort: 59000 + index * 100,
    credentialService: `org.pulchra.sdk.live.${randomBytes(16).toString('hex')}`,
  }]));
  t.after(async () => {
    lifetime.abort();
    await Promise.allSettled([...starts]);
    const stopped = await Promise.allSettled([...sessions].map(session => session.stop()));
    const errors = stopped.filter(result => result.status === 'rejected').map(result => result.reason);
    // Preserve both sides of a failed handshake, but never account credentials.
    const diagnostics = await readFile(path.join(root, 'native.log'), 'utf8').catch(() => '');
    await mkdir(path.join(repository, 'test-results'), {recursive:true});
    await writeFile(path.join(repository, 'test-results', 'live-native.log'), diagnostics);
    await writeFile(path.join(repository, 'test-results', 'live-native-stderr.log'),
      await readFile(path.join(root, 'native-stderr.log'), 'utf8').catch(() => ''));
    if (process.platform === 'win32') {
      // Remove only this run's random test namespaces; deleting files does not
      // remove the native host's Windows Credential Manager records.
      const services = Object.values(accounts).map(account => `.${account.credentialService}`);
      const options = {encoding: 'utf8', windowsHide: true, timeout: 15000};
      try {
        const targets = () => execFileSync('cmdkey.exe', ['/list'], options).split(/\r?\n/)
          .map(line => /^\s*Target:\s*(.+)$/.exec(line)?.[1].trim())
          .filter(target => target && services.some(service => target.endsWith(service)));
        let remaining = targets();
        for (let attempt = 0; remaining.length && attempt < 2; attempt++) {
          for (const target of remaining) {
            try {execFileSync('cmdkey.exe', [`/delete:${target}`], options);}
            catch (error) {errors.push(error);}
          }
          remaining = targets();
        }
        if (remaining.length) errors.push(new Error('Disposable acceptance credentials remain.'));
      } catch (error) {errors.push(error);}
    }
    await rm(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
    if (!process.env.PULCHRA_TEST_ROOT) {
      await rmdir(base).catch(error => {
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
      });
    }
    if (errors.length) throw new AggregateError(errors, 'Failed to clean up live test hosts.');
  });
  async function open(name, launch, onPending) {
    const account = accounts[name];
    const diagnostics = [];
    const started = startHost({authentication: account.authentication, consent: true, community_access: true,
      ...(launch ?? {community_id: account.communityId})}, {
      ...(process.env.PULCHRA_TEST_HOST ? {binary: path.resolve(process.env.PULCHRA_TEST_HOST)} : {}),
      dataRoot: account.dataRoot, credentialService: account.credentialService,
      listenerPort: account.listenerPort, signal, onPending,
      spawnHost: (binary, args, options) => {
        const child = spawn(binary, args, options);
        // stderr contains diagnostics only; stdout carries private credentials.
        createInterface({input:child.stderr, crlfDelay:Infinity}).on('line', line =>
          appendFileSync(path.join(root, 'native-stderr.log'), `[${name}] ${line}\n`));
        return child;
      },
      log: (message, options) => {
        onNativeLog(name, message, options);
        const detail = `${message} ${JSON.stringify(options?.fields ?? {})}`;
        diagnostics.push(detail);
        if (diagnostics.length > 20) diagnostics.shift();
        appendFileSync(path.join(root, 'native.log'), `[${name}] ${detail}\n`);
      },
    });
    starts.add(started);
    try {
      const session = await started;
      sessions.add(session); account.communityId = session.communityId;
      await writeFile(path.join(root, 'accounts.json'), JSON.stringify(accounts, null, 2), {mode: 0o600});
      return session;
    } catch (error) {
      t.diagnostic(`${name} startup failed:\n${diagnostics.join('\n')}`);
      throw error;
    } finally {starts.delete(started);}
  }
  let owner, bot, user, channelId;
  await t.test('create a disposable owner and community through the public startup API', async () => {
    if (accountOwner) {
      const account=accounts.owner;
      const native=await startAccountHost({consent:true},{dataRoot:account.dataRoot,
        credentialService:account.credentialService,listenerPort:account.listenerPort,signal,
        binary:process.env.PULCHRA_TEST_HOST,log:()=>{}});
      sessions.add(native);
      await native.request('account.prepare');
      await native.request('account.enroll',{username:account.authentication.username,
        passphrase:account.authentication.passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
      await native.request('community.create',{display_name:'SDK live acceptance',description:'',visibility:'private'});
      owner={...await native.connectCommunity(),native,stop:()=>native.stop()};
    } else owner = await open('owner', {create_community: {display_name: 'SDK live acceptance', visibility: 'private'}});
    assert.equal((await owner.client.getSession()).identity_id, owner.client.authorId);
  });
  if (!owner) throw new Error('Owner provisioning failed; inspect the failed fixture checkpoint.');

  async function invite() {
    const before = await owner.client.community.invites({kind: 'list'});
    const ids = new Set(before.items.map(item => item.invite_id));
    let page;
    try {page = await owner.client.community.invites({kind: 'create', use_limit: 1, approval_mode: 'approval_required'});}
    catch (error) {
      if (!(error instanceof HostApiError) || ![409, 503].includes(error.status)) throw error;
      // Creation may have committed before delivery failed. Never create twice.
      page = await owner.client.community.invites({kind: 'list'});
    }
    const created = page.items.find(item => !ids.has(item.invite_id) && !item.revoked && item.use_count === 0);
    assert.ok(created, 'A new one-use invitation must be readable after creation.');
    return created.invite_uri;
  }
  async function admit(name, first = false) {
    const deadline = setTimeout(() => lifetime.abort(new Error(`${name} admission exceeded 90 seconds; see test-results/live-native.log and live-native-stderr.log`)), 90000);
    try { return await admitBeforeDeadline(name, first); }
    catch(error) { throw lifetime.signal.aborted ? lifetime.signal.reason : error; }
    finally { clearTimeout(deadline); }
  }
  async function admitBeforeDeadline(name, first) {
    const invitation = await invite();
    const pending = Promise.withResolvers();
    let issued = false;
    const joining = open(name, {invite_uri: invitation, profile: {displayName: accounts[name].authentication.username},
      ...(name === 'bot' ? {requested_permissions: botPermissions} : {})}, pending.resolve);
    joining.then(() => {issued = true;}, pending.reject);
    await pending.promise;
    const deadline = Date.now() + 30000;
    let row;
    while (!row) {
      const page = await owner.client.community.joins({kind: 'list'});
      row = page.rows.find(item => item.username === accounts[name].authentication.username);
      if (!row) {assert.ok(Date.now() < deadline, 'Pending admission must reach the owner.'); await delay(200, undefined, {signal});}
    }
    assert.equal(issued, false, 'An unapproved account must not receive credentials.');
    assert.equal(row.profile.display_name, accounts[name].authentication.username);
    if (name === 'user') {assert.equal(row.bot_channel, null); assert.equal(row.bot_role, null);}
    t.diagnostic(`${name}: approving admission; dialer=${owner.client.authorId < row.identity_id ? 'owner' : name}`);
    try {
      const reviewed = await owner.client.community.joins({kind: 'review', host_device: row.host_device,
        request_id: row.request_id, identity_id: row.identity_id, device_id: row.device_id, approve: true});
      assert.equal(reviewed.reviewed, true);
    } catch (error) {
      if (!(error instanceof HostApiError) || ![409, 503].includes(error.status)) throw error;
      // The joining process proves the signed decision committed. Do not replay it.
    }
    if (first) {
      const deadline = Date.now() + 30000;
      for (;;) {
        try {await owner.client.getSession();}
        catch (error) {if (error instanceof HostApiError && error.status === 401) break; throw error;}
        assert.ok(Date.now() < deadline, 'First admission must replace the genesis credential.');
        await delay(100, undefined, {signal});
      }
      t.diagnostic('owner: renewing credential after admission');
      await owner.renewCredential();
      t.diagnostic('owner: credential renewed');
    }
    const session = await joining;
    assert.equal(session.client.authorId, row.identity_id);
    return {session, row};
  }
  await t.test('admit a bot and renew the owner after first-peer runtime replacement', async () => {
    const admitted = await admit('bot', true);
    bot = admitted.session; channelId = admitted.row.bot_channel;
    assert.match(channelId, /^[a-f0-9]{64}$/);
  });
  if (!bot) throw new Error('Bot admission failed; inspect the failed fixture checkpoint.');
  if (!includeUser) return {owner, bot, channelId, signal, open};
  let ready = false;
  await t.test('admit an ordinary user with channel access', async () => {
    user = (await admit('user')).session;
    if (grantUserRole) {
      const roles = await owner.client.permission.admin({kind: 'list_roles'});
      assert.equal(roles.kind, 'roles');
      const roleId = newOperationId();
      const created = await owner.client.permission.admin({kind: 'create_role', operation_id: newOperationId(),
        expected_policy_revision: roles.policy_revision, placement: null,
        role: {id: roleId, kind: 'custom', name: 'SDK test member', description: '', color: null, icon_image: null,
          position: 0, permissions: '2199023255555', mentionable: false, display_separately: false, revision: '1'}});
      assert.equal(created.kind, 'saved', JSON.stringify(created));
      const current = await owner.client.permission.admin({kind: 'list_roles'});
      const assigned = await owner.client.permission.admin({kind: 'assign_role', operation_id: newOperationId(),
        expected_policy_revision: current.policy_revision, role_id: roleId,
        member_id: user.client.authorId, expected_role_revision: '1'});
      assert.equal(assigned.kind, 'saved', JSON.stringify(assigned));
    }
    const deadline = Date.now() + 30000;
    while (!await user.client.permission.can('send', {channelId})) {
      assert.ok(Date.now() < deadline, 'Assigned permissions must reach the user peer.');
      await delay(200, undefined, {signal});
    }
    ready = true;
  });
  if (!ready) throw new Error('User permissions failed; inspect the failed fixture checkpoint.');
  await writeFile(path.join(root, 'fixture.json'), JSON.stringify({channelId}));
  return {owner, bot, user, channelId, signal, open};
}
