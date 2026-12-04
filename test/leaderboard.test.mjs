import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {writeJson, readJson} from '@pulchra/standard-library/storage';
import {slashCommands} from '@pulchra/standard-library/commands';
import {commandDefinitions, createCommandsHandler} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {LeaderboardModule} from '../.build/modules/leaderboard.js';
import {LevelsModule} from '../.build/modules/levels.js';
import {DailyStreakModule} from '../.build/modules/daily-streak.js';
import {StarboardModule} from '../.build/modules/starboard.js';
import {StatsModule} from '../.build/modules/stats.js';
import {embedTree} from './helpers/embed-tree.mjs';
import {runLocalEmbedScript} from './helpers/local-embed-script.mjs';

const id = n => n.toString(16).padStart(64, '0'), DAY = 86400000;
const nodes = n => [n, ...n.children.flatMap(nodes)];
const text = n => n.text + n.children.map(text).join('');
const rows = tree => nodes(tree).filter(n => n.children.some(c => c.tag === 'member-name'));
const numberedRows = tree => nodes(tree).filter(n => n.children[0]?.children[0]?.tag === 'strong' && /^#\d+$/.test(text(n.children[0].children[0])));
const member = row => row.children.find(n => n.tag === 'member-name').attributes['data-member-id'];

async function fixture(t) {
  const root = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'leaderboard-')) + path.sep);
  t.after(() => rm(root, {recursive: true, force: true}));
  let now = Date.UTC(2026, 8, 1), tree, response, sequence = 1000;
  const folder = name => new URL(name + '/', root);
  const levels = new LevelsModule(folder('levels'), () => now), streaks = new DailyStreakModule(folder('streaks'), () => now), starboard = new StarboardModule(folder('starboard'));
  const sources = {levels, daily_streaks: streaks, starboard, top_yappers: new StatsModule(folder('stats'), levels, () => now)};
  let module = new LeaderboardModule(folder('leaderboard'), sources, () => now);
  const client = {communityId: id(1),
    channelId: id(4),
    authorId: id(2),
    permission: {
      can: async () => true
    },
    command: {
      request: async body => {
        response = body.action ?? body;
        const html = response.embed_html;
        if (html) tree = embedTree(html);
        return {id: id(90)};
      }
    },
    community: {
      query: async ({kind}) => ({kind, args: {value: {rows: [], next_cursor: null}}})
    }};
  const invoke = async (options = {}) => {
    const handler = createCommandsHandler(client, slashCommands(module), id(99));
    await handler({next: String(++sequence), rows: [{id: id(sequence), actor: id(3), channel: id(4), action: {kind: 'invoke', bot: id(2), name: 'leaderboard', catalog_revision: id(99), arguments: options, expires_at_ms: Date.now() + 60000}}]});
    return tree;
  };
  const dispatch = async (button, extra = {}, event = 'click') => {
    const values = Object.fromEntries(nodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value]));
    const handler = createInteractionsHandler(client, {'leaderboard.view': c => module.update(c)});
    await handler({next: String(++sequence), rows: [{id: id(sequence), actor: id(3), channel: id(4), action: {kind: 'interact', bot: id(2), action_id: (button.action ?? button.events[event]).id, arguments: {...values, ...button.arguments, ...extra}, source: {post_id: id(90), revision: tree.revision, button: 0, element: button.id, event}, expires_at_ms: Date.now() + 60000}}]});
    return tree;
  };
  const click = async label => {
    const button = nodes(tree).find(n => n.tag === 'button' && text(n) === label);
    assert.ok(button, `Missing button ${label}`); return dispatch(button);
  };
  const select = category => {
    const values = () => Object.fromEntries(nodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value]));
    tree = runLocalEmbedScript(tree, {id: 'leaderboard-category-trigger', type: 'click', values: values()}).tree;
    const index = ['levels', 'daily_streaks', 'starboard', 'top_yappers'].indexOf(category);
    const button = nodes(tree).find(n => n.id === `leaderboard-category-option-${index}`);
    const result = runLocalEmbedScript(tree, {id: button.id, type: 'click', values: values()});
    assert.equal(result.submit, true); tree = result.tree;
    return dispatch(button);
  };
  return {root, folder, client, sources, invoke, click, select, tree: () => tree, response: () => response,
    module: () => module, advance: days => {now += days * DAY;},
    restart: () => {module = new LeaderboardModule(folder('leaderboard'), sources, () => now);},
    history: () => readJson(new URL(`${id(1)}/history.json`, folder('leaderboard'))),
    wins: values => writeJson(new URL(`${id(1)}/state.json`, folder('stats')), {version: 1, enabled: false, category: '', channel: '', revision: 0,
      since: now, day: Math.floor(now / DAY), active: {}, messages: {}, seen: {}, slots: {}, pending: [], wins: Object.fromEntries(values.map(([n, wins]) => [id(n), wins]))}),
    xp: values => writeJson(new URL(`${id(1)}/state.json`, folder('levels')), {version: 1, enabled: false, doubling: 7, messageXp: 10, reactionXp: 2, voiceXp: 5, channelId: '', excluded: [], revision: 0, since: now,
      members: Object.fromEntries(values.map(([n, xp]) => [id(n), {xp, voiceMs: 0}])), seen: {}, pending: []}),
    streaks: (values, enabled = false) => writeJson(new URL(`${id(1)}/state.json`, folder('streaks')), {version: 1, enabled, recordOnly: true, lossThreshold: 3, channelId: id(4), revision: 0, since: now, day: Math.floor(now / DAY),
      members: Object.fromEntries(values.map(([n, current]) => [id(n), {current, best: 100, paused: false, active: [], protectedDay: -1}])), pending: []}),
    repost: (n, author, overrides = {}) => writeJson(new URL(`${id(1)}/posts/${id(n)}.json`, folder('starboard')), {sourceChannel: id(5), messageId: id(n), generation: 0, postId: id(n + 100), channelId: id(4), authorId: id(author), ...overrides}),
  };
}

test('/leaderboard is wired into the production command and interaction catalog', async () => {
  const {commands} = await import('../.build/commands.js');
  const command = commands.find(command => command.name === 'leaderboard');
  assert.ok(command, 'Missing /leaderboard');
  assert.ok(!command.requiredPermissions || command.requiredPermissions === '0');
  const catalog = commandDefinitions(commands); // Also enforce the host's total command limit.
  assert.deepEqual(catalog.find(command => command.name === 'leaderboard').options.map(option => option.name), ['category']);
  assert.deepEqual(catalog.find(command => command.name === 'leaderboard').options[0].choices, [
    {label: 'Levels', value: 'levels'},
    {label: 'Daily Streaks', value: 'daily_streaks'},
    {label: 'Starboard', value: 'starboard'},
    {label: 'Top Yappers', value: 'top_yappers'},
  ]);
  assert.equal(catalog.find(command => command.name === 'leaderboard').options[0].required, false);
  const {default: bot} = await import('../bot.mjs');
  assert.equal(typeof bot.interactions['leaderboard.view'], 'function');
});

test('leaderboard uses the shared styled dropdown and keeps opening the menu local', async t => {
  const f = await fixture(t), tree = await f.invoke();
  assert.equal(nodes(tree).filter(n => n.tag === 'select').length, 0, 'No browser-native menu');
  const trigger = nodes(tree).find(n => n.id === 'leaderboard-category-trigger');
  assert.ok(trigger, 'Missing shared dropdown trigger');
  assert.equal(text(trigger), 'Levels');
  const values = Object.fromEntries(nodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value]));
  const opened = runLocalEmbedScript(tree, {id: trigger.id, type: 'click', values});
  assert.equal(opened.submit, false);
  assert.equal(nodes(opened.tree).find(n => n.id === 'leaderboard-category-popup').styles.display, 'flex');
  assert.equal(nodes(tree).find(n => n.field?.name === 'selected_days').field.value, 7);
  assert.equal(nodes(tree).filter(n => n.id?.startsWith('leaderboard-category-option-')).length, 4);
});

test('production dispatch: 10 per page, correct 7/30-day movement, member displays, all categories and restart persistence', async t => {
  const f = await fixture(t), tail = Array.from({length: 9}, (_, i) => [i + 6, 900 - i * 50]);
  await f.xp([[3, 3000], [4, 2000], [5, 1000], ...tail]);
  await f.streaks([[3, 7], [4, 12]]);
  await f.repost(50, 3); await f.repost(51, 3); await f.repost(52, 4);
  await f.module().capture(f.client);
  f.advance(23);
  await f.xp([[4, 4000], [3, 3000], [5, 1000], ...tail]);
  await f.module().capture(f.client);
  f.advance(7);
  await f.xp([[3, 5000], [4, 4000], [5, 1000], ...tail]);
  f.restart();
  let tree = await f.invoke();
  assert.equal(f.response().ephemeral, false);
  assert.equal(f.response().body, '', 'The leaderboard reply contains only the embed');
  assert.equal(rows(tree).length, 10);
  assert.deepEqual(rows(tree).slice(0, 3).map(member), [id(3), id(4), id(5)]);
  assert.match(text(rows(tree)[0]), /#1\+1lvl /);
  assert.match(text(rows(tree)[1]), /#2-1lvl /);
  assert.match(text(rows(tree)[2]), /#3—lvl /);
  tree = await f.click('Next');
  assert.equal(rows(tree).length, 2); assert.match(text(rows(tree)[0]), /#11/);
  assert.match(text(tree), /Page 2 \/ 2/);
  tree = await f.click('30d');
  assert.equal(rows(tree).length, 10); assert.match(text(rows(tree)[0]), /#1—/);
  tree = await f.select('daily_streaks');
  assert.deepEqual(rows(tree).map(member), [id(4), id(3)]);
  assert.match(text(rows(tree)[0]), /12 days/);
  tree = await f.select('starboard');
  assert.match(text(rows(tree)[0]), /2 reposts/);
  assert.match(text(rows(tree)[1]), /1 repost$/);
  assert.match(text(tree), /2026-09-01/);
  await f.wins([[3, 2], [4, 5]]);
  tree = await f.select('top_yappers');
  assert.deepEqual(rows(tree).map(member), [id(4), id(3)]);
  assert.match(text(rows(tree)[0]), /5 wins/);
  assert.equal(nodes(tree).find(n => n.field?.name === 'selected_days').field.value, 30);
  f.restart(); assert.match(text(await f.invoke({category: 'top_yappers'})), /5 wins/);
});

test('leaderboard keeps ten rows and requests every member avatar on each page in every category', async t => {
  const f = await fixture(t);
  const members = Array.from({length: 12}, (_, i) => [i + 3, 100 - i]);
  await f.xp(members);
  await f.streaks(members);
  await f.wins(members);
  for (const [memberId] of members) await f.repost(50 + memberId, memberId);
  for (const category of ['levels', 'daily_streaks', 'starboard', 'top_yappers']) {
    let tree = await f.invoke({category});
    for (const count of [10, 2]) {
      assert.equal(rows(tree).length, count);
      assert.equal(nodes(tree).filter(node => node.tag === 'img').length, count);
      rows(tree).forEach(row => {
        const avatar = nodes(row).find(node => node.tag === 'img');
        assert.deepEqual(avatar?.image?.asset, {kind: 'member_avatar', member_id: member(row)},
          `${category}: each row requests its ranked member's profile picture`);
      });
      if (count === 10) tree = await f.click('Next');
    }
  }
});

test('every leaderboard page has ten numbered rows, with dashes for missing data', async t => {
  const f = await fixture(t);
  for (const category of ['levels', 'daily_streaks', 'starboard', 'top_yappers']) {
    const tree = await f.invoke({category});
    assert.equal(numberedRows(tree).length, 10);
    assert.deepEqual(numberedRows(tree).map(text), Array.from({length: 10}, (_, i) => `#${i + 1}———`));
    assert.equal(nodes(tree).filter(n => n.image || n.tag === 'member-name').length, 0);
  }
  await f.xp([[3, 100]]);
  let tree = await f.invoke();
  assert.equal(numberedRows(tree).length, 10); assert.equal(rows(tree).length, 1);
  assert.deepEqual(numberedRows(tree).slice(1).map(text), Array.from({length: 9}, (_, i) => `#${i + 2}———`));
  await f.xp(Array.from({length: 12}, (_, i) => [i + 3, 100 - i]));
  await f.invoke(); tree = await f.click('Next');
  assert.equal(numberedRows(tree).length, 10); assert.equal(rows(tree).length, 2);
  assert.deepEqual(numberedRows(tree).slice(2).map(text), Array.from({length: 8}, (_, i) => `#${i + 13}———`));
});

test('empty states, missing history, new entrants, ties, invalid choices, page clamping and community isolation', async t => {
  const f = await fixture(t);
  assert.equal(rows(await f.invoke()).length, 0);
  assert.doesNotMatch(text(f.tree()), /rank history unavailable|changes shown as/);
  assert.equal(nodes(f.tree()).filter(n => n.tag === 'button').length, 8, 'Period and refresh buttons plus a dropdown trigger and four local options');
  await f.xp([[4, 100], [3, 100], [2, 9999], [5, 0]]);
  let tree = await f.invoke();
  await f.module().update({client: f.client, options: {page: 999}, update: async html => {tree = embedTree(html);}});
  assert.deepEqual(rows(tree).map(member), [id(3), id(4)]);
  assert.doesNotMatch(text(tree), /Page 1 \/ 1/);
  assert.equal((await f.history()).snapshots.length, 1, 'Same-day snapshots are immutable');
  f.advance(7); tree = await f.invoke();
  assert.match(text(rows(tree)[0]), /NEW/);
  await f.invoke({category: 'stars'});
  assert.equal(f.response().ephemeral, true); assert.match(f.response().body, /Choose/);
  for (const options of [{days: 8}, {days: '7'}, {category: 'stars'}, {page: 0}, {page: 1.5}]) {
    await f.module().update({client: f.client, options, update: async () => assert.fail('Invalid interaction updated the card')});
  }
  f.client.communityId = id(88);
  assert.equal(rows(await f.invoke()).length, 0);
  f.client.communityId = id(1);
  f.advance(1); tree = await f.invoke();
  assert.match(text(rows(tree)[0]), /#1—/, 'Do not substitute a nearby snapshot');
  assert.doesNotMatch(text(tree), /rank history unavailable|changes shown as|Rank change since/);
  f.advance(31); await f.module().capture(f.client);
  assert.equal((await f.history()).snapshots.length, 1, 'History is bounded to the lookback period');
});

test('Refresh reloads current scores while preserving the category, period and page', async t => {
  const f = await fixture(t), scores = Array.from({length: 12}, (_, i) => [i + 3, 100 - i]);
  await f.streaks(scores);
  await f.invoke({category: 'daily_streaks'});
  await f.click('30d');
  let tree = await f.click('Next');
  assert.match(text(rows(tree).at(-1)), /89 days/);
  await f.streaks([...scores.slice(0, -1), [14, 20]]);
  tree = await f.click('Refresh');
  assert.match(text(rows(tree).at(-1)), /20 days/);
  assert.match(text(tree), /Page 2 \/ 2/);
  assert.deepEqual(nodes(tree).find(n => n.id === 'refresh').arguments, {days: 30, page: 2});
  assert.equal(nodes(tree).find(n => n.field?.name === 'category').field.value, 'daily_streaks');
});

test('current daily streaks settle before ranking and saved reposts count once after removal', async t => {
  const f = await fixture(t);
  await f.streaks([[3, 9]], true);
  f.advance(1);
  assert.equal(rows(await f.invoke({category: 'daily_streaks'})).length, 0);
  await f.repost(50, 3, {postId: null, generation: 3});
  await f.repost(51, 3, {postId: null, pending: {operationId: id(80), html: 'pending'}});
  await f.repost(52, 4, {authorId: undefined});
  const tree = await f.invoke({category: 'starboard'});
  assert.equal(rows(tree).length, 1);
  assert.match(text(rows(tree)[0]), /1 repost$/);
  assert.doesNotMatch(text(tree), /older repost|could not be attributed|original message is unavailable/);
});

test('startup and UTC midnight capture history without command traffic and stop cleanly', {timeout: 5000}, async t => {
  const f = await fixture(t), stop = new AbortController();
  t.after(() => stop.abort());
  await f.xp([[3, 83]]);
  f.advance(1 - 30 / DAY);
  await f.module().start(f.client, {signal: stop.signal});
  assert.deepEqual((await f.history()).snapshots[0].ranks.levels, [id(3)]);
  f.advance(30 / DAY);
  for (let i = 0; i < 20 && (await f.history()).snapshots.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal((await f.history()).snapshots.length, 2);
  stop.abort();
});

test('existing Starboard repost authors are recovered and persisted for later snapshots', async t => {
  const f = await fixture(t);
  await f.repost(50, 3, {authorId: undefined});
  let queries = 0;
  f.client.community.query = async ({kind}) => {
    queries++;
    return {kind, args: {value: {rows: [{post_id: `post05_${id(50)}`, channel_id: `channel05_${id(5)}`, author_profile_id: `profile05_${id(3)}`}], next_cursor: null}}};
  };
  assert.match(text(await f.invoke({category: 'starboard'})), /1 repost/);
  const saved = await readJson(new URL(`${id(1)}/posts/${id(50)}.json`, f.folder('starboard')));
  assert.equal(saved.authorId, id(3));
  await f.invoke({category: 'starboard'});
  assert.equal(queries, 1);
});

test('adding Top Yappers preserves old category history and starts its own comparison history', async t => {
  const f = await fixture(t);
  await f.xp([[3, 100], [4, 50]]); await f.wins([[3, 1], [4, 2]]);
  await f.module().capture(f.client);
  const old = await f.history(); delete old.snapshots[0].ranks.top_yappers;
  await writeJson(new URL(`${id(1)}/history.json`, f.folder('leaderboard')), old);
  await f.invoke({category: 'top_yappers'});
  assert.deepEqual((await f.history()).snapshots[0].ranks.levels, old.snapshots[0].ranks.levels);
  assert.deepEqual((await f.history()).snapshots[0].ranks.top_yappers, [id(4), id(3)]);
  f.advance(7); await f.wins([[3, 5], [4, 2]]);
  let tree = await f.invoke({category: 'top_yappers'});
  assert.match(text(rows(tree)[0]), /#1\+15 wins/);
  const history = await f.history(); delete history.snapshots[0].ranks.top_yappers;
  await writeJson(new URL(`${id(1)}/history.json`, f.folder('leaderboard')), history);
  tree = await f.invoke({category: 'top_yappers'});
  assert.match(text(rows(tree)[0]), /#1—5 wins/);
  assert.doesNotMatch(text(tree), /Rank change since/);
});
