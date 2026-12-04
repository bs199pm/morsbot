import assert from 'node:assert/strict';
import test from 'node:test';
import {matchingRoles, PermissionSync} from '../.build/modules/community-builder/permissions.js';
import {parseSetup} from '../.build/modules/community-builder/config.js';
import {communityFixture, id} from './helpers/community-fixture.mjs';

test('builder resolves protected names by kind even with renamed roles and custom lookalikes', () => {
  const owner = {name:'Founder', kind:'owner'};
  const everyone = {name:'Members', kind:'everyone'};
  const custom = {name:'Readers', kind:'custom'};
  const roles = [owner, everyone, custom, {name:'owner', kind:'custom'}];
  for (const name of ['Owner', 'owner']) assert.deepEqual(matchingRoles(roles,name), [owner]);
  for (const name of ['Everyone', 'everyone']) assert.deepEqual(matchingRoles(roles,name), [everyone]);
  assert.deepEqual(matchingRoles(roles,'Readers'), [custom]);
  assert.deepEqual(matchingRoles(roles,'readers'), []);
});

async function fixture(t) {
  const config = {categories: {Private: {permissions: [
    {role: 'everyone', deny: ['viewChannels']}, {role: 'Readers', allow: ['viewChannels']},
  ], channels: {Chat: {}}}}};
  const f = await communityFixture(config); t.after(f.close);
  f.roles.push({id: id(30), name: 'Everyone', kind: 'everyone', position: 0, revision: '1'},
    {id: id(32), name: 'everyone', kind: 'custom', position: 2, revision: '1'},
    {id: id(31), name: 'Readers', kind: 'custom', position: 1, revision: '1'});
  const scope=id(9);
  f.groups.push({name:'Private',channel_group_id:'channel_group05_'+scope});
  const native = f.permission.admin;
  const canView = () => {
    const rows = f.access.get(scope)?.overrides;
    const member = rows?.get(`member:${id(3)}`)?.value;
    if (BigInt(member?.deny ?? 0) & 1n) return false;
    return !!(BigInt(member?.allow ?? 0) & 1n) || !(BigInt(rows?.get(`role:${id(30)}`)?.value.deny ?? 0) & 1n);
  };
  // Model the native distinction: category inspection uses base grants;
  // category mutations also authorize every synced child with its overrides.
  f.permission.admin = async body => {
    if (body.kind === 'set_overwrite' && !canView()) throw Object.assign(new Error('Host API returned 403'), {status: 403});
    const result = await native(body);
    if (body.kind === 'read_overwrites') Object.assign(result, {viewer_id: id(3)});
    return result;
  };
  const sync=()=>new PermissionSync(parseSetup(config),{groups:f.groups,channels:[]},f.permission.admin).run(true);
  return {...f, scope, canView, sync};
}

test('/community does not grant itself an exception to a configured View denial', async t => {
  const f = await fixture(t);
  await f.sync();
  assert.equal(f.canView(),false);
  const writes=f.writes.filter(row=>row.kind==='set_overwrite');
  assert.deepEqual(writes.map(row=>row.target.id),[id(31),id(30)]);
  assert.ok(writes.every(row=>row.target.kind==='role'));
  const count=f.writes.length;await f.sync();assert.equal(f.writes.length,count);
});

test('applying a category rule leaves existing bot grants unchanged', async t => {
  const f = await fixture(t);
  await f.permission.admin({kind: 'read_overwrites', scope: {kind: 'category', id: f.scope},
    target: {kind: 'member', id: id(3)}, cursor: null, limit: 100});
  f.access.get(f.scope).overrides.set(`member:${id(3)}`, {
    target: {kind: 'member', id: id(3)}, value: {allow: '2', deny: '128'}, revision: '1',
  });
  await f.sync();
  assert.deepEqual(f.access.get(f.scope).overrides.get(`member:${id(3)}`).value, {allow: '2', deny: '128'});
});

test('an already locked-out bot reports the affected scope without more policy writes', async t => {
  const f = await fixture(t);
  await f.permission.admin({kind: 'read_overwrites', scope: {kind: 'category', id: f.scope},
    target: {kind: 'role', id: id(30), revision: '1'}, cursor: null, limit: 100});
  f.access.get(f.scope).overrides.set(`role:${id(30)}`, {
    target: {kind: 'role', id: id(30)}, value: {allow: '0', deny: '1'}, revision: '1',
  });
  const count = f.writes.length;
  await assert.rejects(f.sync,/Permission denied during set_overwrite for Private/);
  assert.equal(f.writes.length, count);
});
