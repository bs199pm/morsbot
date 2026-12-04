import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {newOperationId} from '@pulchra/standard-library';
import {commandDefinitions, permissionMask} from '@pulchra/standard-library/commands';
import {runClient} from '../../node_modules/@pulchra/standard-library/src/event.mjs';
import {createFixture} from './fixture.mjs';

test('every production slash command responds through a real community', {timeout:900000}, async t => {
  await mkdir('.test-output', {recursive:true});
  const directory = await mkdtemp(path.resolve('.test-output/all-commands-'));
  const previous = [process.env.MORSBOT_DATA_ROOT, process.env.MORSBOT_CONFIG_ROOT];
  process.env.MORSBOT_DATA_ROOT = path.join(directory, 'data');
  process.env.MORSBOT_CONFIG_ROOT = path.join(directory, 'config');
  t.after(async () => {
    for (const [index, key] of ['MORSBOT_DATA_ROOT', 'MORSBOT_CONFIG_ROOT'].entries()) {
      if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index];
    }
    await rm(directory, {recursive:true, force:true});
  });
  for (const [file, value] of Object.entries({
    'community-builder/setup.json':JSON.parse(await readFile(new URL('../../modules/community-builder/setup.json', import.meta.url), 'utf8')),
    'roles/reaction_roles.json':[],
    'morsreply/ai.json':{baseUrl:'http://127.0.0.1:8080/v1', model:'acceptance', systemPrompt:'Acceptance test.', timeoutMs:1000},
  })) {
    const target = path.join(process.env.MORSBOT_CONFIG_ROOT, file);
    await mkdir(path.dirname(target), {recursive:true});
    await writeFile(target, JSON.stringify(value));
  }
  // Import after setting isolated paths: never read or mutate the operator's settings.
  const {default: production} = await import('../../bot.mjs');
  const cards = ['clean_streaks', 'clean_streaks manage', 'community', 'daily_streak', 'games',
    'leaderboard', 'levels', 'levels view', 'morsreply manage', 'music', 'poll', 'roles',
    'starboard', 'stats', 'trial', 'welcome_leave manage'];
  const cases = new Map(cards.map(name => [name, {card:true}]));
  cases.set('morsbot ping', {ping:true});
  for (const [name, options, expected] of [
    ['daily_streak set', {days:3}, /3 days/],
    ['daily_streak pause', {}, /Paused:/],
    ['daily_streak unpause', {}, /Unpaused:/],
    ['levels set', {xp:10}, /10 XP/],
    ['levels give', {xp:5}, /15 XP/],
    ['music join', {}, /Music is disabled/],
    ['music leave', {}, /Music is not in this channel/],
    ['trial complain', {description:'Live acceptance complaint'}, /Trials are disabled/],
    ['morsbot clear', {}, /Deleted \d+ messages? in the selected channel\.$/],
    ['morsbot restart', {}, /Restarting Morsbot/],
    ['morsbot kill', {}, /Stopping Morsbot/],
  ]) cases.set(name, {options, expected});
  const names = commandDefinitions(production.commands).map(command => command.name).sort();
  assert.deepEqual([...cases.keys()].sort(), names, 'Every production command needs an explicit live acceptance case');
  const recent = [];
  const log = line => {recent.push(line); if (recent.length > 40) recent.shift();};
  const {owner, bot, channelId} = await createFixture(t, {
    includeUser:false, botPermissions:permissionMask(production.requestedPermissions), onNativeLog:(name, line) => log(`[${name}] ${line}`),
  });
  async function until(read, accepts, label) {
    const deadline = Date.now() + 45000;
    for (;;) {
      const value = await read();
      if (accepts(value)) return value;
      assert.ok(Date.now() < deadline, `${label}: ${JSON.stringify(value)}\n${recent.join('\n')}`);
      await delay(100);
    }
  }
  const controls = [];
  const restart = () => controls.push('restart'), kill = () => controls.push('kill');
  process.on('pulchra-bot:restart', restart); process.on('pulchra-bot:kill', kill);
  const stop = new AbortController(), ready = Promise.withResolvers();
  // Real production handlers and SDK stream; process control is observed by this harness.
  const running = runClient(bot.client, {commands:production.commands, interactions:production.interactions, onReady:ready.resolve},
    {signal:stop.signal, log});
  running.catch(ready.reject);
  try {
    await ready.promise;
    const catalog = await until(() => owner.client.command.request({kind:'catalog', channel_id:channelId}),
      page => page.rows.some(row => row.actor === bot.client.authorId || (row.action?.commands ?? row.commands)?.length === names.length), 'catalog replication');
    const row = catalog.rows.find(row => (row.action?.commands ?? row.commands)?.length === names.length);
    assert.ok(row, 'Complete production catalog must reach the community owner');
    assert.deepEqual((row.action?.commands ?? row.commands).map(c => c.name).sort(), names);
    for (const [name, scenario] of cases) {
      let passed = false;
      await t.test(`/${name}`, async () => {
        const args = {...scenario.options};
        if (/^(daily_streak |levels (set|give))/.test(name)) args.user = owner.client.authorId;
        if (name === 'trial complain') args.accused = bot.client.authorId;
        const id = newOperationId();
        await owner.client.command.request({kind:'write', operation_id:id, channel_id:channelId,
          action:{kind:'invoke', bot:bot.client.authorId, catalog_revision:row.id, name, arguments:args, expires_at_ms:Date.now()+45000}});
        const result = await until(() => owner.client.command.request({kind:'status', invocation_id:id}),
          value => value.state === 'completed', `/${name} reply`);
        assert.ok(result.response_id, `/${name} must return a response`);
        if (scenario.ping) {
          assert.equal(result.ephemeral_reply?.action.ephemeral,true);
          assert.match(result.ephemeral_reply.action.body,/User request → Morsbot received:/);
          assert.match(result.ephemeral_reply.action.body,/Morsbot command processing:/);
          // Simulate the submitting UI's receipt after observing the private result.
          await owner.client.command.request({kind:'write',operation_id:newOperationId(),channel_id:channelId,
            action:{kind:'displayed',bot:bot.client.authorId,invocation:id,response_id:result.response_id,elapsed_ms:10000}});
          const edited = await until(() => owner.client.command.request({kind:'status',invocation_id:id}),
            value=>value.ephemeral_reply?.action.body.includes('Total request'),'private ping edit');
          assert.equal(edited.response_id,result.response_id);
        }
        if (name === 'leaderboard') {
          await until(() => owner.client.command.request({kind:'embeds', channel_id:channelId, post_ids:[result.response_id]}),
            page => page.rows.some(row => row.embed), '/leaderboard public card');
        } else if (scenario.card) assert.ok(result.response_embed, `/${name} must return its card`);
        if (scenario.expected) assert.match(result.ephemeral_reply?.action.body ?? '', scenario.expected);
        if (/^levels (set|give)$/.test(name)) {
          const state = JSON.parse(await readFile(path.join(process.env.MORSBOT_DATA_ROOT, 'modules/levels', bot.client.communityId, 'state.json'), 'utf8'));
          assert.equal(state.members[owner.client.authorId].xp, name === 'levels set' ? 10 : 15);
        }
        if (name.startsWith('daily_streak ')) {
          const state = JSON.parse(await readFile(path.join(process.env.MORSBOT_DATA_ROOT, 'modules/daily-streak', bot.client.communityId, 'state.json'), 'utf8'));
          assert.equal(state.members[owner.client.authorId].current, 3);
          assert.equal(state.members[owner.client.authorId].paused, name === 'daily_streak pause');
        }
        passed = true;
      });
      assert.ok(passed, `Stopping at the first failed acceptance checkpoint: /${name}`);
    }
    assert.deepEqual(controls, ['restart', 'kill']);
  } finally {
    stop.abort(); await running;
    process.removeListener('pulchra-bot:restart', restart); process.removeListener('pulchra-bot:kill', kill);
  }
});
