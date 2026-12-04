import assert from 'node:assert/strict';
import test from 'node:test';
import {writeFile} from 'node:fs/promises';
import {communityFixture, id} from './helpers/community-fixture.mjs';
import {CommunitySync} from '../.build/modules/community-builder/sync.js';
import {parseSetup} from '../.build/modules/community-builder/config.js';
import {LiveProgress, progressBits, liveVisible} from '../.build/modules/community-builder/live-progress.js';
import {embedVisible} from '../node_modules/@pulchra/standard-library/src/generated/embed-runtime.mjs';
const nodes = tree => [tree, ...tree.children.flatMap(nodes)];
const percent = (values, section) => progressBits.reduce((sum, bit) => sum + (values[`${section}_${bit}`] ? bit : 0), 0);

for (const [section, setup] of [
  ['roles', {roles: ['First', 'Second', 'Third'].map(name => ({name}))}],
  ['permissions', {categories: {Uncategorized: {Chat: {permissions: [101, 102, 103].map(member => ({memberId: id(member), allow: ['sendMessages'], deny: []}))}}}}],
  ['emojis', {emojis: ['first', 'second', 'third'].map(name => ({name, imageURL: 'icon.png'}))}],
]) test(`${section} publishes every completed item without skipping intermediate percentages`, async t => {
  const f = await communityFixture(setup); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('sequential progress fixture'));
  const button = nodes(f.tree()).find(node => node.id === `sync-${section}`);
  await f.module.sync(f.context(button.arguments));
  assert.deepEqual(f.progressStates.filter(state => state.values.sync_live).map(state => percent(state.values, section)), [0, 33, 66, 100]);
});

test('channel sync finishes settings and reports each channel before creating the next', async t => {
  const names = ['First', 'Second', 'Third'];
  const f = await communityFixture({categories: {Uncategorized: {
    First: {imageURL: 'icon.png', vc: false}, Second: {anon: true, vc: false}, Third: {vc: false},
  }}}); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('sequential progress fixture'));
  const button = nodes(f.tree()).find(node => node.id === 'sync-channels');
  const boundaries = [], command = f.community.command;
  f.community.command = async request => {
    if (request.kind === 'create_channel') boundaries.push({
      name: request.args.name, percent: percent(f.progressStates.at(-1).values, 'channels'),
      completed: f.channels.filter(row => names.includes(row.name)).map(row => ({name: row.name,
        position: row.position, calling: f.settings.get(row.channel_id).calling_enabled,
        icon: !!f.settings.get(row.channel_id).icon, anonymous: f.anonymous.has(row.channel_id)})),
    });
    return command(request);
  };
  await f.module.sync(f.context(button.arguments));
  const first = {name: 'First', position: '0', calling: false, icon: true, anonymous: false};
  const second = {name: 'Second', position: '1', calling: false, icon: false, anonymous: true};
  assert.deepEqual(boundaries, [
    {name: 'First', percent: 0, completed: []},
    {name: 'Second', percent: 33, completed: [first]},
    {name: 'Third', percent: 66, completed: [first, second]},
  ]);
  assert.deepEqual(f.progressStates.filter(state => state.values.sync_live).map(state => percent(state.values, 'channels')), [0, 33, 66, 100]);
});

test('a failed channel stops later channel creation and keeps confirmed progress', async t => {
  const f = await communityFixture({categories: {Uncategorized: {
    First: {vc: false}, Second: {imageURL: 'icon.png'}, Third: {},
  }}}); t.after(f.close);
  await writeFile(new URL('icon.png', f.file), Buffer.from('failed channel fixture'));
  f.asset.channelIconImages = async () => {throw new Error('Second channel icon rejected');};
  const button = nodes(f.tree()).find(node => node.id === 'sync-channels');
  await f.module.sync(f.context(button.arguments));
  assert.deepEqual(f.progressStates.filter(state => state.values.sync_live).map(state => percent(state.values, 'channels')), [0, 33]);
  assert.equal(percent(f.progressStates.at(-1).values, 'channels'), 33);
  assert.equal(f.channels.some(row => row.name === 'Third'), false);
  assert.match(f.status(), /Second channel icon rejected/);
});

test('category sync publishes each completed category before creating the next one', async t => {
  const names = ['First', 'Second', 'Third'];
  const f = await communityFixture({categories: Object.fromEntries(names.map(name => [name, {}]))}); t.after(f.close);
  const button = nodes(f.tree()).find(node => node.id === 'sync-categories');
  const boundaries = [], command = f.community.command;
  f.community.command = async request => {
    if (request.kind === 'create_channel_group') boundaries.push({
      name: request.args.name,
      percent: percent(f.progressStates.at(-1).values, 'categories'),
      completed: f.groups.filter(row => names.includes(row.name)).map(row => ({name: row.name, position: row.position})),
    });
    return command(request);
  };
  await f.module.sync(f.context(button.arguments));
  assert.deepEqual(boundaries, [
    {name: 'First', percent: 0, completed: []},
    {name: 'Second', percent: 33, completed: [{name: 'First', position: '0'}]},
    {name: 'Third', percent: 66, completed: [{name: 'First', position: '0'}, {name: 'Second', position: '1'}]},
  ]);
  assert.deepEqual(f.progressStates.filter(state => state.values.sync_live).map(state => percent(state.values, 'categories')), [0, 33, 66, 100]);
  assert.equal(percent(f.progressStates.at(-1).values, 'categories'), 100);
});

test('a category failure retains confirmed progress and starts no later categories', async t => {
  const f = await communityFixture({categories: {First: {}, Second: {}, Third: {}}}); t.after(f.close);
  const button = nodes(f.tree()).find(node => node.id === 'sync-categories');
  const command = f.community.command;
  f.community.command = async request => {
    if (request.kind === 'create_channel_group' && request.args.name === 'Second') throw new Error('Second category rejected');
    return command(request);
  };
  await f.module.sync(f.context(button.arguments));
  assert.deepEqual(f.progressStates.filter(state => state.values.sync_live).map(state => percent(state.values, 'categories')), [0, 33]);
  assert.equal(percent(f.progressStates.at(-1).values, 'categories'), 33);
  assert.equal(f.progressStates.at(-1).values.sync_live, '');
  assert.deepEqual(f.groups.filter(row => ['First', 'Second', 'Third'].includes(row.name)).map(row => row.name), ['First']);
  assert.match(f.status(), /Second category rejected/);
});

test('partial channel placement and role settings contribute without counting omitted settings', async t => {
  const setup = {categories: {General: {Chat: {description: 'Wanted'}}},
    roles: [{name: 'Member', description: 'Wanted', mentionable: false}]};
  const f = await communityFixture(setup); t.after(f.close);
  f.roles.push({...f.roles[0], id: id(40), kind: 'custom', name: 'Member', description: 'Old', mentionable: false});
  const state = await new CommunitySync(f.client, parseSetup(setup), f.file, Date.now() + 60000).assess();
  assert.equal(state.channels.percent, 25, 'existing name matches; category, position and description do not');
  assert.equal(state.roles.percent, 66, 'name and mentionable match while description does not');
  assert.equal(f.writes.length, 0);
});

test('bars change before sync finishes, use private state, and consume only one interaction response', async t => {
  const setup = {roles: [{name: 'First'}, {name: 'Second'}]};
  const f = await communityFixture(setup); t.after(f.close);
  const initialTree = f.tree();
  const button = nodes(initialTree).find(node => node.id === 'sync-roles');
  let release, reached;
  const gate = new Promise(resolve => {release = resolve;});
  const blocked = new Promise(resolve => {reached = resolve;});
  const admin = f.permission.admin;
  f.permission.admin = async body => {
    if (body.kind === 'create_role' && body.role.name === 'First') await new Promise(resolve => setTimeout(resolve, 800));
    if (body.kind === 'create_role' && body.role.name === 'Second') {reached(); await gate;}
    return admin(body);
  };
  const context = f.context(button.arguments), update = context.update;
  let replies = 0;
  context.update = async value => {assert.equal(++replies, 1); await update(value);};
  const running = f.module.sync(context);
  try {
    await blocked;
    assert.equal(replies, 0, 'intermediate progress must not consume the one-response allowance');
    const live = f.progressStates.at(-1);
    assert.equal(live.values.sync_live, `${button.arguments.progress_token}:roles`);
    assert.equal(percent(live.values, 'roles'), 50);
    assert.equal(live.viewer, context.userId);
    assert.equal(live.revision, context.source.revision);
    const viewer = {member_id: context.userId, role_ids: [], permissions: '0'};
    const visibleNodes = (node, state) => embedVisible(node.visibility, viewer, state)
      ? [node, ...node.children.flatMap(child => visibleNodes(child, state))] : [];
    const labels = value => visibleNodes(initialTree, {version: live.version, values: {...live.values, sync_live: value}})
      .map(node => node.attributes?.['aria-label']).filter(label => label?.endsWith(' live sync progress'));
    assert.deepEqual(labels(live.values.sync_live), ['Roles live sync progress']);
    assert.ok(labels(`${button.arguments.progress_token}:all`).length > 1, 'Sync all enables all section bars');
    assert.deepEqual(labels('stale:roles'), [], 'A stale card cannot enable live bars');
    // Validate the actual rendered widths, not just the encoded state.
    const visibleWidths = nodes(initialTree).filter(node => node.visibility?.condition?.op === 'state'
      && node.visibility.condition.key.startsWith('roles_') && live.values[node.visibility.condition.key])
      .reduce((sum, node) => sum + Number(node.attributes?.class?.match(/\bb(\d+)\b/)?.[1] ?? 0), 0);
    assert.equal(visibleWidths, 50);
  } finally {release(); await running;}
  assert.equal(replies, 1);
  assert.equal(percent(f.progressStates.at(-1).values, 'roles'), 100);
  assert.equal(f.progressStates.at(-1).values.sync_live, '');
  assert.doesNotMatch(f.status(), /Working|items processed|fully matched|community-busy|operation-progress|created ·/);
  assert.match(f.status(), /100% synced/);
  const newButton = nodes(f.tree()).find(node => node.id === 'sync-roles');
  assert.notEqual(newButton.arguments.progress_token, button.arguments.progress_token, 'late progress cannot replace a refreshed card');
});

test('every integer percentage has an exact live width within native viewer-state limits', async t => {
  const f = await communityFixture({}); t.after(f.close);
  const context = f.context({progress_token: 'test'});
  const progress = new LiveProgress(context);
  const baseline = await new CommunitySync(f.client, parseSetup({}), f.file, Date.now() + 60000).assess();
  for (let n = 0; n <= 100; n++) {
    for (const row of Object.values(baseline)) row.percent = n;
    await progress.send(baseline, true);
    const state = f.progressStates.at(-1);
    assert.equal(Object.keys(state.values).length, 64);
    assert.ok(Buffer.byteLength(JSON.stringify(state.values)) <= 4096);
    for (const section of Object.keys(baseline)) assert.equal(percent(state.values, section), n);
  }
  assert.deepEqual(liveVisible('fresh', 'roles').condition.conditions.map(rule => rule.equals), ['fresh:roles', 'fresh:all']);
});
