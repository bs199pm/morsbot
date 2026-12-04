import assert from 'node:assert/strict';
import test from 'node:test';
import {commands} from '../.build/commands.js';
import bot from '../bot.mjs';
import {rolesFixture, nodes, fields, id} from './helpers/roles-fixture.mjs';
import {embedTree} from './helpers/embed-tree.mjs';
import {readFile, writeFile} from 'node:fs/promises';

test('/roles is registered with private admin management and public picker callbacks', () => {
  const command = commands.find(command => command.name === 'roles');
  assert.ok(command, '/roles must appear in the production slash-command catalog');
  assert.equal(command.requiredPermissions, '549755813888');
  assert.equal(typeof bot.interactions['roles.manage'], 'function');
  assert.equal(typeof bot.interactions['roles.pick'], 'function');
});

test('home toggle disables role changes and publishing, persists across restart, and enables existing pickers again', async t => {
  const f = await rolesFixture(t); await f.open();
  const toggle = () => nodes(f.tree()).find(node => node.id === 'toggle');
  assert.ok(toggle(), 'The /roles home page must provide an enable/disable control');
  assert.equal(toggle().arguments.enabled, false, 'Existing behavior starts enabled');
  await f.click('save-channel', {choice: '1'}); await f.click('publish');
  const status = [...f.posts.keys()][0], gender = [...f.posts.keys()][2];
  await f.choose(gender, 0);
  const held = structuredClone([...f.assignments.entries()]);
  const savedConfig = await f.groups();
  const stale = {...fields(f.tree()), ...toggle().arguments};
  await f.click('toggle');
  assert.equal(toggle().arguments.enabled, true);
  const saved = JSON.parse(await readFile(new URL(id(1) + '.json', f.root), 'utf8'));
  assert.equal(saved.enabled, false); assert.equal(saved.channelId, id(4));
  assert.equal(Object.keys(saved.posts).length, 7);
  f.restart(); await f.open();
  assert.equal(toggle().arguments.enabled, true);
  await f.choose(status, 0); await f.choose(gender, 0);
  assert.deepEqual([...f.assignments.entries()], held, 'Disabled clicks neither grant nor remove roles');
  assert.ok(nodes(embedTree(f.replies.at(-1).embed_html)).some(node => node.text.includes('disabled')));
  await f.click('publish');
  assert.equal(f.posts.size, 7); assert.equal(f.edits.length, 0);
  assert.ok(nodes(f.tree()).some(node => node.text.includes('Enable reaction roles')));
  await f.dispatch('roles.manage', stale);
  assert.ok(nodes(f.tree()).some(node => node.text.includes('Settings changed')));
  await f.click('open'); await f.click('preview');
  assert.equal(f.replies.at(-1).kind, 'respond_interaction_ephemeral', 'Preview remains available while disabled');
  await f.click('back'); await f.click('toggle');
  await f.choose(status, 0); await f.choose(gender, 0);
  assert.ok(f.assignments.get(id(11)).some(row => row.role_id === id(20)));
  assert.ok(!f.assignments.get(id(11)).some(row => row.role_id === id(24)));
  assert.equal(f.posts.size, 7, 'Existing pickers resume without republishing');
  assert.deepEqual(await f.groups(), savedConfig);
});

test('production /roles flow edits JSON, previews privately, publishes one per group and grants roles', async t => {
  const f = await rolesFixture(t);
  await f.open(); await f.click('open');
  assert.equal(fields(f.tree()).title, 'Status Roles');
  await f.click('preview', {title: 'Unsaved preview'});
  const preview = embedTree(f.replies.at(-1).embed_html);
  assert.ok(nodes(preview).some(node => node.text === 'Unsaved preview'));
  assert.ok(nodes(preview).filter(node => node.action).every(node => node.attributes.disabled !== undefined));
  assert.equal((await f.groups())[0].title, 'Status Roles');
  assert.equal(f.posts.size, 0);
  await f.click('save', {title: 'Recovery status'});
  assert.equal((await f.groups())[0].title, 'Recovery status');
  await f.click('back');
  await f.click('save-channel', {choice: '1'});
  await f.click('publish');
  assert.equal(f.posts.size, 7);
  assert.ok([...f.posts.values()].every(post => post.channel === id(4)));
  const status = [...f.posts.keys()][0], age = [...f.posts.keys()][1], gender = [...f.posts.keys()][2];
  const silentSuccess = () => {
    assert.equal(f.replies.at(-1).kind, 'respond_interaction', 'Successful role clicks must acknowledge the picker without a private message');
    assert.deepEqual(f.replies.at(-1).updates, []);
  };
  await f.choose(status, 0); silentSuccess(); await f.choose(status, 1); silentSuccess();
  assert.deepEqual(f.assignments.get(id(11)).map(row => row.role_id), [id(21)], 'Unique roles switch');
  await f.choose(age, 0); silentSuccess(); const count = f.mutations.length; await f.choose(age, 1);
  assert.equal(f.mutations.length, count, 'Permanent choice stays fixed');
  await f.choose(age, 0);
  assert.equal(f.mutations.length, count, 'Clicking the selected permanent role cannot remove it');
  await f.choose(gender, 0); silentSuccess(); await f.choose(gender, 1); silentSuccess(); await f.choose(gender, 0); silentSuccess();
  assert.deepEqual(f.assignments.get(id(11)).map(row => row.role_id).sort(), [id(21), id(22), id(25)]);
  const before = f.mutations.length; await f.choose(gender, 2);
  assert.equal(f.mutations.length, before, 'Missing role does nothing');
  assert.deepEqual(f.replies.at(-1).updates, []);
  f.restart(); await f.open(); await f.click('publish');
  assert.equal(f.posts.size, 7); assert.equal(f.edits.length, 0);
  await f.click('open'); await f.click('save', {description: 'Updated recovery prompt'}); await f.click('back');
  await f.choose(status, 0);
  assert.equal(f.mutations.length, before, 'Stale picker cannot grant roles after config changes');
  await f.click('publish');
  assert.equal(f.posts.size, 7); assert.equal(f.edits.length, 1);
  await f.choose(status, 0);
  assert.ok(f.assignments.get(id(11)).some(row => row.role_id === id(20)));
  assert.deepEqual(f.errors, []);
});

test('clicking the selected continent clears a unique choice silently and allows choosing again', async t => {
  const f = await rolesFixture(t);
  f.setRoles([...f.roles(), {id: id(30), name: 'South America', kind: 'custom', revision: '1', position: 10}]);
  await f.open(); await f.click('save-channel', {choice: '1'}); await f.click('publish');
  const group = (await f.groups()).find(group => group.title === 'Continent');
  assert.equal(group.type, 'unique');
  const post = [...f.posts.values()].find(post => nodes(post.tree).some(node => node.text === 'Continent'));
  const postId = [...f.posts.keys()].find(key => f.posts.get(key) === post);
  const selected = nodes(post.tree).find(node => node.id?.startsWith('selected-') && node.arguments.index === group.roles.findIndex(role => role.role.replace(/^@/, '') === 'South America'));
  assert.ok(selected);
  f.assignments.set(id(11), [{role_id: id(24), revision: '1'}]);
  await f.dispatch('roles.pick', selected.arguments, {source: postId, channel: id(4), user: id(11)});
  assert.deepEqual(f.assignments.get(id(11)).map(row => row.role_id), [id(24), id(30)]);
  await f.dispatch('roles.pick', selected.arguments, {source: postId, channel: id(4), user: id(11)});
  assert.deepEqual(f.assignments.get(id(11)).map(row => row.role_id), [id(24)], 'Clearing the continent preserves roles from other groups');
  assert.equal(f.mutations.at(-1).kind, 'unassign_role');
  assert.equal(f.replies.at(-1).kind, 'respond_interaction');
  assert.deepEqual(f.replies.at(-1).updates, []);
  await f.dispatch('roles.pick', selected.arguments, {source: postId, channel: id(4), user: id(11)});
  assert.deepEqual(f.assignments.get(id(11)).map(row => row.role_id), [id(24), id(30)]);
  assert.deepEqual(f.errors, []);
});

test('publishing refreshes existing pickers after a layout update without changing groups or duplicating posts', async t => {
  const f = await rolesFixture(t); await f.open();
  await f.click('save-channel', {choice: '1'}); await f.click('publish');
  const config = await readFile(f.config, 'utf8'), postIds = [...f.posts.keys()];
  const stateFile = new URL(id(1) + '.json', f.root);
  const state = JSON.parse(await readFile(stateFile, 'utf8'));
  // Older releases only recorded the group data hash, so unchanged JSON hid layout updates.
  for (const saved of Object.values(state.posts)) {
    const post = f.posts.get(saved.postId);
    saved.version = nodes(post.tree).find(node => node.id === 'pick-0').arguments.version;
    post.tree = embedTree('<div><h2>Old picker layout</h2></div>');
  }
  await writeFile(stateFile, JSON.stringify(state));
  f.restart(); await f.open(); await f.click('publish');
  assert.equal(f.edits.length, 7, 'Every existing picker must receive the current rendered layout');
  assert.deepEqual([...f.posts.keys()], postIds);
  assert.equal(f.deletions.length, 0);
  assert.equal(await readFile(f.config, 'utf8'), config);
  for (const post of f.posts.values()) {
    assert.equal(post.revision, 2);
    assert.ok(nodes(post.tree).some(node => node.id === 'role-choices'));
    assert.ok(nodes(post.tree).some(node => node.id === 'picker-type'));
    assert.ok(post.tree.presentation.rules.some(rule => rule.selector === '#role-choices button' && rule.styles['text-align'] === 'left'));
  }
  f.restart(); await f.open(); await f.click('publish');
  assert.equal(f.edits.length, 7, 'The same rendered layout should not be edited again');
  await f.choose(postIds[0], 0);
  assert.deepEqual(f.assignments.get(id(11)).map(row => row.role_id), [id(20)]);
  assert.deepEqual(f.errors, []);
});

test('group and button creation, removal, stale edit protection, channel migration and deletion', async t => {
  const f = await rolesFixture(t); await f.open();
  const old = fields(f.tree());
  await f.click('new');
  await f.click('add-role', {title: 'Test group'});
  assert.equal(fields(f.tree()).title, 'Test group');
  await f.click('save', {role_0: '@Adult', label_0: 'Adult role'});
  assert.equal((await f.groups()).at(-1).roles[0].role, '@Adult');
  await f.dispatch('roles.manage', {...old, step: 'new'});
  assert.equal((await f.groups()).length, 8);
  assert.ok(nodes(f.tree()).some(node => node.text.includes('Settings changed')));
  await f.click('back');
  await f.click('save-channel', {choice: '1'}); await f.click('publish');
  assert.equal(f.posts.size, 8);
  await f.click('save-channel', {choice: '2'}); await f.click('publish');
  assert.equal(f.posts.size, 8); assert.equal(f.deletions.length, 8);
  assert.ok([...f.posts.values()].every(post => post.channel === id(5)));
  await f.click('open', {group_choice: (await f.groups()).at(-1).id});
  await f.click('delete'); await f.click('publish');
  assert.equal(f.posts.size, 7);
  await f.click('open'); await f.click('remove-0'); await f.click('save');
  assert.equal((await f.groups())[0].roles.length, 1);
});

test('0.1.128 permits lower roles for owners and higher members while preserving permission and role boundaries', async t => {
  const f = await rolesFixture(t); await f.open();
  await f.click('save-channel', {choice: '1'}); await f.click('publish');
  const post = [...f.posts.keys()][2];
  const message = () => nodes(embedTree(f.replies.at(-1).embed_html)).map(node => node.text).join(' ');
  f.setAssignable(false);
  f.setRoles([...f.roles(), {id: id(98), name: 'owner', kind: 'owner', position: 4294967295, revision: '1'},
    {id: id(99), name: 'Moderator', kind: 'custom', position: 101, revision: '1'},
    {id: id(97), name: 'Peer', kind: 'custom', position: 100, revision: '1'}]);
  f.assignments.set(id(11), [{role_id: id(98), revision: '1'}]);
  await f.choose(post, 0); assert.match(message(), /Assign roles/);
  assert.doesNotMatch(message(), /community owner|highest role|regular member/);
  assert.equal(f.mutations.length, 0);
  f.setAssignable(true);
  for (const roleId of [id(98), id(99), id(97), null]) {
    const held = roleId ? [{role_id: roleId, revision: '1'}] : [];
    f.assignments.set(id(11), structuredClone(held));
    await f.choose(post, 0);
    assert.deepEqual(f.assignments.get(id(11)).map(row => row.role_id), [...held.map(row => row.role_id), id(24)]);
    await f.choose(post, 0);
    assert.deepEqual(f.assignments.get(id(11)), held, 'Removing a lower role preserves higher roles and ownership');
  }
  const count = f.mutations.length;
  for (const position of [100, 101]) {
    f.setRoles(f.roles().map(role => role.id === id(24) ? {...role, position} : role));
    await f.choose(post, 0); assert.match(message(), /not completed/);
    assert.equal(f.mutations.length, count, 'The native role boundary remains authoritative');
    f.assignments.set(id(11), [{role_id: id(24), revision: '1'}]);
    await f.choose(post, 0); assert.match(message(), /not completed/);
    assert.equal(f.mutations.length, count, 'Removing a role also enforces its hierarchy boundary');
    f.assignments.set(id(11), []);
  }
  assert.deepEqual(f.errors, []);
});

test('duplicate names, denied roles and forged or stale pickers do not grant roles', async t => {
  const f = await rolesFixture(t); await f.open();
  await f.click('save-channel', {choice: '1'}); await f.click('publish');
  const status = [...f.posts.keys()][0];
  const button = nodes(f.posts.get(status).tree).find(node => node.id === 'pick-0');
  await f.dispatch('roles.pick', button.arguments, {channel: id(4), source: id(90), user: id(11)});
  assert.equal(f.mutations.length, 0);
  f.setRoles([...f.roles(), {...f.roles()[0], id: id(90)}]);
  await f.choose(status, 0); assert.equal(f.mutations.length, 0);
  f.setRoles(f.roles().slice(0, -1)); f.setFailRole('Suffering');
  await f.choose(status, 0); assert.equal(f.mutations.length, 0);
  assert.ok(nodes(embedTree(f.replies.at(-1).embed_html)).some(node => node.text.includes('not completed')));
  await f.open(); await f.click('open'); await f.click('save', {role_1: '@Suffering'});
  assert.equal((await f.groups())[0].roles[1].role, '@Recovering');
  await f.click('back'); f.setAllowed(false); await f.click('publish');
  assert.equal(f.posts.size, 7);
});

test('empty configuration and maximum-sized groups fit native signed replies', async t => {
  const f = await rolesFixture(t);
  await writeFile(f.config, '[]'); await f.open(); await f.click('new'); await f.click('delete');
  assert.deepEqual(await f.groups(), []);
  await writeFile(f.config, JSON.stringify(Array.from({length: 20}, (_, i) => ({id: id(i + 1000), title: 't'.repeat(120),
    description: 'd'.repeat(1000), type: 'any', roles: Array.from({length: 12}, (_, j) => ({role: String(j).padEnd(128, 'r'), description: 'b'.repeat(128)}))}))));
  await f.open(); await f.click('open'); await f.click('preview');
  assert.equal(f.replies.at(-1).kind, 'respond_interaction_ephemeral');
  assert.deepEqual(f.errors, []);
});
