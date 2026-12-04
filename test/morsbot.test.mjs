import {watchCommands} from './helpers/dispatch-pages.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import morsbot from '../bot.mjs';
import {commandDefinitions, registerCommands} from '@pulchra/standard-library/commands';

const id = n => n.toString(16).padStart(64, '0');
test('access and channel changes invalidate every channel consumer once', async t => {
  const modules = await import('../.build/commands.js');
  const names = ['music', 'stats', 'levels', 'trials', 'welcomeLeave', 'starboard', 'dailyStreak', 'cleanStreak', 'roles'];
  const client = {communityId: id(3)}, calls = [];
  for (const name of names) t.mock.method(modules[name], 'invalidateChannels', actual => {
    assert.equal(actual, client);
    calls.push(name);
  });
  morsbot.onAccess({}, client);
  assert.deepEqual(calls, names);
  calls.length = 0;
  morsbot.onChannelChange({type: 'channel.updated', entityId: id(4)}, client);
  assert.deepEqual(calls, names);
});

for (const name of ['welcome_leave manage', 'games', 'community']) test(`main bot replaces the demo catalog and opens /${name}`, {timeout:5000}, async () => {
  const stop = new AbortController(), writes = [];
  const previous = id(90);
  let revision;
  const client = {authorId:id(1),
    channelId:id(4),
    communityId:id(3),
    permission: {
      can:async () => true
    },
    channel: {
      listCommunity:async () => ({channels:[{id:id(4),name:'general'}],nextCursor:null})
    },
    command: {
      async request(body) {
        if (body.kind === 'own_catalog') return {record:{id:previous,action:{commands:[{name:'ping'},{name:'demo card'}]}}};
        if (body.action?.kind === 'register') {writes.push(body); revision=body.operation_id; return {id:revision};}
        if (body.kind === 'pending') return {next:'1',rows:[{id:id(10),actor:id(2),channel:id(4),action:{
              kind:'invoke',bot:id(1),name,catalog_revision:revision,arguments:{},expires_at_ms:Date.now()+60000,
            }}]};
        writes.push(body); stop.abort(); return {id:body.operation_id};
      }
    }};
  const catalog = ['clean_streaks','clean_streaks manage','community','daily_streak','daily_streak pause','daily_streak set','daily_streak unpause','games','leaderboard','levels','levels give','levels set','levels view','morsbot clear','morsbot kill','morsbot ping','morsbot restart','morsreply manage','music','music join','music leave','poll','roles','starboard','stats','trial','trial complain','welcome_leave manage'];
  assert.deepEqual(commandDefinitions(morsbot.commands).map(c => c.name), catalog);
  assert.equal(typeof morsbot.onMessage,'function','Morsreply handles incoming mentions and replies');
  const {games} = await import('../.build/commands.js');
  assert.deepEqual(Object.keys(morsbot.interactions).sort(),[...games.choices.map(game=>game.action.id),'clean_streak.manage','clean_streaks.settings','community.sync','daily_streak.manage','leaderboard.view','levels.manage','morsreply.manage','music.manage','poll.setup','poll.vote','roles.manage','roles.pick','starboard.manage','stats.manage','trial.manage','trial.review','trial.vote','welcome_leave.save','welcome_leave.preview'].sort());
  revision = await registerCommands(client,morsbot.commands);
  assert.equal(writes[0].action.expected_revision,previous);
  assert.deepEqual(writes[0].action.commands.map(c => c.name), catalog);
  await watchCommands(client,morsbot.commands,revision,{signal:stop.signal,log:() => stop.abort()})
    .catch(error => {if (!stop.signal.aborted) throw error;});
  assert.equal(writes.length,2);
  assert.equal(writes[1].action.ephemeral,true);
  if (name === 'games') {
    assert.equal(writes[0].action.commands.find(c => c.name === 'games').required_permissions,'0');
    for (const game of games.choices) {
      assert.ok(writes[1].action.embed_html.includes(game.title.replaceAll('&','&amp;')));
      assert.ok(writes[1].action.embed_html.includes(game.action.id));
      for(const suffix of game.startOptions?.map(option=>option.label)??[game.singlePlayerOnly?'solo':'bot'])
        assert.ok(writes[1].action.embed_html.includes(`data-id="${game.id}-${suffix}"`));
      assert.equal(writes[1].action.embed_html.includes(`data-id="${game.id}-human"`),!game.singlePlayerOnly);
    }
  } else if (name === 'community') {
    assert.match(writes[1].action.embed_html,/Community builder/);
    assert.match(writes[1].action.embed_html,/sync-channels/);
    assert.match(writes[1].action.embed_html,/sync-emojis/);
  } else {
    assert.match(writes[1].action.embed_html,/Welcome &amp; goodbye/);
    assert.match(writes[1].action.embed_html,/general/);
  }
});

