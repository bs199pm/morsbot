import assert from 'node:assert/strict';
import test from 'node:test';
import {commandDefinitions} from '@pulchra/standard-library/commands';
import bot from '../bot.mjs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {createCommandsHandler} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {slashCommands, permissionMask} from '@pulchra/standard-library/commands';
import {TrialsModule} from '../.build/modules/trials.js';
import {embedTree} from './helpers/embed-tree.mjs';
import {embedNodes} from './helpers/local-embed-script.mjs';

const id = n => n.toString(16).padStart(64, '0');
const admin = id(4), accuser = id(5), accused = id(6), voter = id(7), reviewChannel = id(20), category = id(21);
const defaults = {step: 'save', revision: '0', enabled: true, channel: reviewChannel, choice: '-1', category, verdict_minutes: 1, punishment_minutes: 1};

async function fixture(t) {
  const directory = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'morsbot-trials-')) + path.sep);
  let now = Date.now(), module = new TrialsModule(directory, () => now), sequence = 100, controller = new AbortController();
  const posts = [], updates = [], replies = [], creates = [], applied = [], operations = new Map(), logs = [];
  t.after(async () => {
    controller.abort();
    const resolved = path.resolve(fileURLToPath(directory));
    assert.ok(resolved.startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(resolved).startsWith('morsbot-trials-'), 'Fixture cleanup stays inside the temporary directory');
    await rm(directory, {recursive: true, force: true});
  });
  const remember = (key, body, create) => {
    if (operations.has(key)) {const previous = operations.get(key); assert.deepEqual(body, previous.body); return previous.receipt;}
    const receipt = create(); operations.set(key, {body: structuredClone(body), receipt}); return receipt;
  };
  const client = {communityId: id(1),
    channelId: id(2),
    authorId: id(3),
    permission: {
      can: async () => true,
      admin: async body => body.kind === 'capabilities' ? {kind: 'capabilities', policy_revision: '1', effective_permissions: permissionMask(['manageChannels', 'warnMembers', 'restrictMembers'])}
        : {kind: 'members', rows: [admin, accuser, accused, voter, id(8)].map((member, i) => ({id: member, display_name: `Member ${i}`, state: 'active'})), next_cursor: null}
    },
    channel: {
      listCommunity: async () => ({channels: [{id: reviewChannel, name: 'Trial review'}], nextCursor: null})
    },
    message: {
      sendEmbed: async (html, options) => {
        embedTree(html);
        return remember(options.operationId, {html, options}, () => {
          const receipt = {id: id(500 + posts.length)}; posts.push({html, options, id: receipt.id}); return receipt;
        });
      }
    },
    community: {
      query: async () => ({kind: 'channel_groups', args: {value: {rows: [{channel_group_id: `channel_group05_${category}`, name: 'Trials'}], next_cursor: null}}}),
      command: async body => remember(body.args.operation_id, body, () => {creates.push(body); return {kind: 'committed', args: {receipt: {operation_id: body.args.operation_id, channel_id:'channel05_'+id(64)}}};})
    },
    member: {
      membership: async body => remember(body.operation_id, body, () => {applied.push(body); return {kind: 'action_saved', operation_id: body.operation_id, action_id: body.action_id};})
    },
    command: {
      request: async body => {
        const html = body.embed_html ?? body.action?.embed_html;
        if (html) embedTree(html);
        if (body.kind.startsWith('respond_interaction')) updates.push(body); else replies.push(body);
        return {id: id(90)};
      }
    }};
  const state = async () => JSON.parse(await readFile(new URL(`${client.communityId}/state.json`, directory), 'utf8'));
  const command = async (name, args = {}, actor = admin, invocation = id(++sequence)) => {
    await createCommandsHandler(client, slashCommands(module), id(9))({next: '1', rows: [{id: invocation, actor, channel: client.channelId,
      action: {kind: 'invoke', name, bot: client.authorId, catalog_revision: id(9), arguments: args, expires_at_ms: Date.now() + 60000}}]});
    return invocation;
  };
  const interact = async (action, args, actor = admin, channel = client.channelId, source = id(90), invocation = id(++sequence)) => {
    await createInteractionsHandler({...client, channelId: channel}, module.interactions)({next: '1', rows: [{id: invocation, actor, channel,
      action: {kind: 'interact', action_id: action, bot: client.authorId, source: {post_id: source, revision: id(9), button: 0}, arguments: args, expires_at_ms: Date.now() + 60000}}]});
    return invocation;
  };
  const trial = async trialId => (await state()).cases[trialId];
  const manage = async (trialId, step, stage) => interact('trial.manage', {trial: trialId, step, stage: stage ?? (await trial(trialId)).stage});
  const vote = async (trialId, choice, actor = voter, invocation) => {
    const value = await trial(trialId);
    return interact('trial.vote', {trial: trialId, stage: value.stage, choice}, actor, value.channel, value.deliveries.find(d => d.key === value.stage).post, invocation);
  };
  return {client, posts, updates, replies, creates, applied, state, trial, command, interact, manage, vote, logs,
    idle: () => module.locked(client, async () => {}),
    tick: ms => {now += ms;},
    enable: () => interact('trial.manage', defaults),
    complain: () => command('trial complain', {accused, description: 'A detailed complaint <script>escaped</script>.'}, accuser),
    approve: async trialId => interact('trial.review', {trial: trialId, stage: 'review', step: 'approve'}, admin, reviewChannel, (await trial(trialId)).deliveries[0].post),
    restart: async () => {controller.abort(); controller = new AbortController(); module = new TrialsModule(directory, () => now); await module.start(client, {signal: controller.signal, log: m => logs.push(m)});},
  };
}

test('/trial management and public complaint commands are wired into the production bot', () => {
  const definitions = commandDefinitions(bot.commands);
  assert.ok(definitions.some(command => command.name === 'trial'));
  assert.equal(definitions.find(command => command.name === 'trial complain')?.required_permissions, '0');
  for (const action of ['trial.manage', 'trial.review', 'trial.vote']) assert.equal(typeof bot.interactions[action], 'function');
});

test('acceptance: configure /trial -> complain -> review -> created channel -> verdict -> punishment -> automatic mute', async t => {
  const f = await fixture(t);
  await f.command('trial');
  assert.equal(f.replies.at(-1).action.ephemeral, true);
  await f.enable();
  assert.equal((await f.state()).enabled, true);
  const trialId = await f.complain();
  assert.equal(f.posts[0].options.channelId, reviewChannel);
  assert.match(f.posts[0].html, /&lt;script&gt;/);
  assert.equal((await f.trial(trialId)).stage, 'review');
  const reviewTree = embedTree(f.posts[0].html);
  assert.ok(embedNodes(reviewTree).filter(n => n.action).every(n => n.action.required_permissions === permissionMask(['administrator'])));
  await f.approve(trialId);
  assert.equal(f.creates.length, 1);
  assert.equal(f.creates[0].args.channel_group_id, `channel_group05_${category}`);
  assert.equal((await f.trial(trialId)).stage, 'verdict');
  await f.vote(trialId, 'guilty');
  await f.vote(trialId, 'not_guilty');
  await f.vote(trialId, 'guilty');
  assert.deepEqual((await f.trial(trialId)).verdict, {[voter]: 'guilty'});
  await f.manage(trialId, 'advance');
  assert.equal((await f.trial(trialId)).stage, 'punishment');
  await f.vote(trialId, 'mute_1d');
  await f.manage(trialId, 'advance');
  assert.equal((await f.trial(trialId)).stage, 'completed');
  assert.equal(f.applied.length, 1);
  assert.equal(f.applied[0].subject, accused);
  assert.deepEqual(f.applied[0].action, {kind: 'restriction', channel: null, duration_seconds: '86400', denied: permissionMask(['sendMessages', 'manageOwnReactions', 'joinCalls', 'shareMedia'])});
  assert.match(f.posts.at(-1).html, /Applied automatically/);
  assert.equal(f.posts.at(-1).options.channelId, reviewChannel);
});

test('vote exclusions, source binding, duplicate events and stale stage controls', async t => {
  const f = await fixture(t); await f.enable(); const trialId = await f.complain(); await f.approve(trialId);
  for (const user of [accuser, accused, f.client.authorId]) await f.vote(trialId, 'guilty', user);
  assert.deepEqual((await f.trial(trialId)).verdict, {});
  const initial = await f.trial(trialId);
  await f.interact('trial.vote', {trial: trialId, stage: 'verdict', choice: 'guilty'}, voter, initial.channel, id(999));
  assert.deepEqual((await f.trial(trialId)).verdict, {});
  const first = await f.vote(trialId, 'not_guilty');
  await f.vote(trialId, 'guilty');
  await f.vote(trialId, 'not_guilty', voter, first);
  assert.equal((await f.trial(trialId)).verdict[voter], 'guilty');
  await f.manage(trialId, 'advance');
  await f.manage(trialId, 'advance', 'verdict');
  assert.equal((await f.trial(trialId)).stage, 'punishment');
  await f.vote(trialId, 'warning', id(8));
  assert.deepEqual((await f.trial(trialId)).punishment, {});
  await f.vote(trialId, 'warning');
  await f.manage(trialId, 'advance');
  assert.deepEqual(f.applied[0].action, {kind: 'warning'});
});

test('restart resumes expired rounds and applies a 3-day mute once', async t => {
  const f = await fixture(t); await f.enable(); const trialId = await f.complain(); await f.approve(trialId);
  await f.vote(trialId, 'guilty');
  f.tick(60001); await f.restart();
  assert.equal((await f.trial(trialId)).stage, 'punishment');
  await f.vote(trialId, 'mute_3d');
  f.tick(60001); await f.restart(); await f.restart();
  assert.equal((await f.trial(trialId)).stage, 'completed');
  assert.equal(f.applied.length, 1); assert.equal(f.applied[0].action.duration_seconds, '259200');
});

test('late votes cannot change verdict, tied verdicts and no votes acquit', async t => {
  const f = await fixture(t); await f.enable();
  for (const tied of [false, true]) {
    const trialId = await f.complain(); await f.approve(trialId);
    if (tied) {await f.vote(trialId, 'guilty'); await f.vote(trialId, 'not_guilty', id(8));}
    f.tick(60000);
    await f.vote(trialId, 'guilty');
    assert.equal((await f.trial(trialId)).stage, 'completed');
    assert.match((await f.trial(trialId)).outcome, /Not guilty/);
  }
  assert.equal(f.applied.length, 0);
});

test('rejection, early end and disabling block new cases without stopping active trials', async t => {
  const f = await fixture(t); await f.enable();
  const rejected = await f.complain(); await f.manage(rejected, 'reject');
  assert.equal((await f.trial(rejected)).stage, 'dismissed');
  assert.equal(f.creates.length, 0);
  const ended = await f.complain(); await f.approve(ended); await f.manage(ended, 'end');
  assert.equal((await f.trial(ended)).stage, 'dismissed');
  const active = await f.complain(); await f.approve(active);
  const pending = await f.complain();
  await f.interact('trial.manage', {...defaults, enabled: false, revision: '1'});
  await f.approve(pending); assert.equal((await f.trial(pending)).stage, 'review');
  const count = Object.keys((await f.state()).cases).length;
  await f.complain(); assert.equal(Object.keys((await f.state()).cases).length, count);
  await f.vote(active, 'guilty'); await f.manage(active, 'advance'); await f.vote(active, 'warning'); await f.manage(active, 'advance');
  assert.equal(f.applied.length, 1);
});

test('punishment ties and no votes apply no punishment', async t => {
  const f = await fixture(t); await f.enable();
  for (const tied of [true, false]) {
    const trialId = await f.complain(); await f.approve(trialId);
    await f.vote(trialId, 'guilty'); await f.vote(trialId, 'guilty', id(8)); await f.manage(trialId, 'advance');
    if (tied) {await f.vote(trialId, 'warning'); await f.vote(trialId, 'mute_1d', id(8));}
    await f.manage(trialId, 'advance');
    assert.equal((await f.trial(trialId)).stage, 'completed');
    assert.match((await f.trial(trialId)).outcome, tied ? /tied/ : /No punishment votes/);
  }
  assert.equal(f.applied.length, 0);
});

test('uncertain channel creation and punishment writes replay identical bodies after restart', async t => {
  const f = await fixture(t); await f.enable(); const trialId = await f.complain();
  const create = f.client.community.command;
  let fail = true;
  f.client.community.command = async body => {const receipt = await create(body); if (fail) {fail = false; throw new Error('Lost create response');} return receipt;};
  await assert.rejects(f.approve(trialId), /Lost create response/);
  assert.equal((await f.trial(trialId)).stage, 'opening');
  await f.restart(); assert.equal(f.creates.length, 1);
  await f.vote(trialId, 'guilty'); await f.manage(trialId, 'advance'); await f.vote(trialId, 'warning');
  const apply = f.client.member.membership;
  fail = true;
  f.client.member.membership = async body => {const receipt = await apply(body); if (fail) {fail = false; throw new Error('Lost punishment response');} return receipt;};
  await assert.rejects(f.manage(trialId, 'advance'), /Lost punishment response/);
  assert.equal((await f.trial(trialId)).stage, 'applying');
  await f.restart(); await f.restart();
  assert.equal(f.applied.length, 1);
  assert.equal((await f.trial(trialId)).stage, 'completed');
});

test('settings validate permissions, destinations, durations, stale saves and complaint inputs', async t => {
  const f = await fixture(t);
  for (const change of [{category: ''}, {channel: ''}, {category: id(999)}, {channel: id(999)}, {verdict_minutes: 0}, {punishment_minutes: 43201}, {verdict_minutes: 1.5}]) {
    await f.interact('trial.manage', {...defaults, ...change});
    assert.match(f.updates.at(-1).embed_html, /Choose|existing|whole-minute/);
  }
  const adminRead = f.client.permission.admin;
  f.client.permission.admin = async body => body.kind === 'capabilities' ? {kind: 'capabilities', policy_revision: '1', effective_permissions: '0'} : adminRead(body);
  await f.enable(); assert.match(f.updates.at(-1).embed_html, /Grant the bot/);
  f.client.permission.admin = adminRead;
  await f.enable(); await f.interact('trial.manage', {...defaults, enabled: false});
  assert.equal((await f.state()).enabled, true);
  for (const args of [{accused: accuser, description: 'Self'}, {accused: id(999), description: 'Missing'}, {accused, description: ''}, {accused, description: 'x'.repeat(2001)}]) await f.command('trial complain', args, accuser);
  assert.deepEqual((await f.state()).cases, {});
});

test('running timers advance both rounds without a click or restart', {timeout: 5000}, async t => {
  const f = await fixture(t);
  t.mock.timers.enable({apis: ['setTimeout']});
  await f.enable(); await f.restart(); const trialId = await f.complain(); await f.approve(trialId);
  await f.vote(trialId, 'guilty');
  const delivered = key => new Promise(resolve => {
    const send = f.client.message.sendEmbed;
    f.client.message.sendEmbed = async (...args) => {const receipt = await send(...args); if (args[0].includes(key)) resolve(); return receipt;};
  });
  let next = delivered('Punishment round'); f.tick(60000); t.mock.timers.tick(60000); await next;
  await f.idle();
  await f.vote(trialId, 'warning');
  next = delivered('Applied automatically'); f.tick(60000); t.mock.timers.tick(60000); await next;
  // Wait for the scheduler to release its serialized save before teardown.
  await f.idle();
  assert.equal((await f.trial(trialId)).stage, 'completed'); assert.equal(f.applied.length, 1);
});

test('lost review delivery and duplicate complaint invocation create only one case and post', async t => {
  const f = await fixture(t); await f.enable(); const send = f.client.message.sendEmbed;
  let fail = true;
  f.client.message.sendEmbed = async (...args) => {const receipt = await send(...args); if (fail) {fail = false; throw new Error('Lost review response');} return receipt;};
  const args = {accused, description: 'Complaint'};
  await assert.rejects(f.command('trial complain', args, accuser, id(10)), /Lost review response/);
  await f.restart(); await f.command('trial complain', args, accuser, id(10));
  assert.equal(f.posts.length, 1); assert.equal(Object.keys((await f.state()).cases).length, 1);
});

test('pending punishment survives lost permissions and refreshes a rejected policy revision', async t => {
  const f = await fixture(t); await f.enable(); const trialId = await f.complain(); await f.approve(trialId);
  await f.vote(trialId, 'guilty'); await f.manage(trialId, 'advance'); await f.vote(trialId, 'warning');
  const adminRead = f.client.permission.admin;
  f.client.permission.admin = async body => body.kind === 'capabilities' ? {kind: 'capabilities', policy_revision: '1', effective_permissions: '0'} : adminRead(body);
  await assert.rejects(f.manage(trialId, 'advance'), /Grant the bot/);
  assert.equal((await f.trial(trialId)).stage, 'applying'); assert.equal(f.applied.length, 0);
  assert.match(f.posts.at(-1).html, /pending/);
  f.client.permission.admin = adminRead;
  const apply = f.client.member.membership; let conflict = true;
  f.client.member.membership = async body => {if (conflict) {conflict = false; return {kind: 'error', code: 'conflict'};} return apply(body);};
  await f.restart(); assert.equal((await f.trial(trialId)).applicationAttempt, 1);
  await f.restart(); assert.equal(f.applied.length, 1); assert.equal((await f.trial(trialId)).stage, 'completed');
});

test('management paginates active trials within the private reply size limit', async t => {
  const f = await fixture(t); await f.enable();
  for (let i = 0; i < 7; i++) await f.complain();
  await f.command('trial');
  const reply = f.replies.at(-1);
  assert.ok(Buffer.byteLength(JSON.stringify(reply)) < 32768);
  const nodes = embedNodes(embedTree(reply.action.embed_html));
  assert.equal(nodes.filter(n => n.id?.startsWith('approve-')).length, 2);
  assert.ok(nodes.some(n => n.id === 'next'));
  await f.interact('trial.manage', {step: 'refresh', page: 1});
  assert.equal(embedNodes(embedTree(f.updates.at(-1).embed_html)).filter(n => n.id?.startsWith('approve-')).length, 2);
  await f.interact('trial.manage', {step: 'refresh', page: 3});
  assert.equal(embedNodes(embedTree(f.updates.at(-1).embed_html)).filter(n => n.id?.startsWith('approve-')).length, 1);
});
