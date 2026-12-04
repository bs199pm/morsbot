import assert from 'node:assert/strict';
import test from 'node:test';
import {renderEmbed} from '@pulchra/standard-library/embeds';
import {embedTree} from './helpers/embed-tree.mjs';
import {embedNodes, runLocalEmbedScript} from './helpers/local-embed-script.mjs';

const id = n => n.toString(16).padStart(64, '0');

for (const kind of ['role', 'user']) {
  test(`${kind} selector searches locally, resolves the selected ID and rejects stale selections`, async () => {
    const title = kind === 'role' ? 'Role' : 'User';
    const {SelectorPreviewEmbed} = await import('../.build/modules/shared/selector-preview.mjs');
    const { [title + 'Directory']: Directory } = await import(`../.build/modules/shared/${kind}-selector/directory.js`);
    const rows = Array.from({length: 500}, (_, i) => ({id: id(i + 1), name: `${kind}-${String(i + 1).padStart(3, '0')}`}));
    let reads = 0;
    const client = {communityId: id(900),
      permission: {
        admin: async operation => {
          reads++;
          if (kind === 'role') {
            assert.deepEqual(operation, {kind: 'list_roles'});
            return {kind: 'roles', rows};
          }
          assert.equal(operation.kind, 'list_members');
          assert.deepEqual(operation.filter, {search: '', role_id: null, state: 'active'});
          const offset = Number(operation.cursor ?? 0);
          return {kind: 'members', rows: rows.slice(offset, offset + 100).map(row => ({id: row.id, display_name: row.name, state: 'active'})),
            next_cursor: offset + 100 < rows.length ? String(offset + 100) : null};
        }
      }};
    const directory = new Directory();
    const data = await directory.data(client, null);
    const {script} = data;
    const html = await renderEmbed(SelectorPreviewEmbed, {kind, ...data});
    let tree = embedTree(html);
    const values = () => Object.fromEntries(embedNodes(tree).filter(node => node.field).map(node => [node.field.name, node.field.value ?? '']));
    const node = name => embedNodes(tree).find(node => node.id === name);
    const local = (name, type = 'click', extra = {}) => {
      const result = runLocalEmbedScript(tree, {id: name, type, values: {...values(), ...extra}});
      assert.equal(result.submit, false);
      tree = result.tree;
    };
    local(null, 'mount');
    local(`${kind}-trigger`);
    assert.equal(node(`${kind}-popup`).styles.display, 'flex');
    local(`${kind}-query`, 'input', {query: `@${kind.toUpperCase()}-499`});
    assert.equal(node('choose-0').children[0].text, `@${kind}-499`);
    local('choose-0', 'click', {query: `@${kind}-499`});
    assert.equal(node(`${kind}-trigger`).children[0].text, `@${kind}-499`);
    assert.equal(node(`${kind}-popup`).styles.display, 'none');
    assert.equal(node(`${kind}-choice`).field.value, '498');
    local(null, 'mount');
    assert.equal(node(`${kind}-choice`).field.value, '498');
    assert.equal(reads, kind === 'role' ? 1 : 5, 'Search and selection do not read the server');
    const draft = values();
    assert.equal(await directory.resolve(client, draft), id(499));
    rows.unshift({id: id(999), name: 'aardvark'});
    directory.invalidate(client);
    await assert.rejects(directory.resolve(client, draft), /list changed/);
    local(`${kind}-query`, 'input', {query: 'missing'});
    assert.equal(node(`${kind}-results`).children[0].text, `No matching ${kind}s.`);
    assert.ok(Buffer.byteLength(script.source) <= 16384);
    assert.ok(Buffer.byteLength(JSON.stringify({embed_html: html})) + 1024 <= 32768);
  });
}

for (const kind of ['role', 'user']) {
  test(`${kind} directory handles empty lists, duplicate names, invalid data and retry`, async () => {
    const title = kind === 'role' ? 'Role' : 'User';
    const { [title + 'Directory']: Directory } = await import(`../.build/modules/shared/${kind}-selector/directory.js`);
    const {SelectorPreviewEmbed} = await import('../.build/modules/shared/selector-preview.mjs');
    let rows = [], fail = false;
    const client = {communityId: id(900),
      permission: {
        admin: async () => {
          if (fail) throw new Error('Offline');
          return kind === 'role' ? {kind: 'roles', rows} : {kind: 'members', rows: rows.map(row => ({id: row.id, display_name: row.name, state: row.state ?? 'active'})), next_cursor: null};
        }
      }};
    const directory = new Directory();
    const data = await directory.data(client, null);
    let tree = embedTree(await renderEmbed(SelectorPreviewEmbed, {kind, ...data}));
    tree = runLocalEmbedScript(tree, {id: null, type: 'mount', values: {}}).tree;
    assert.equal(embedNodes(tree).find(node => node.id === `${kind}-results`).children[0].text, `No ${kind}s available.`);
    assert.equal(await directory.resolve(client, {choice: '-1'}), '');
    assert.equal((await directory.data(client, id(5)))[`${kind}Label`], `Unavailable ${kind}`);
    rows = [{id: id(2), name: 'Same'}, {id: id(1), name: 'Same'}];
    directory.invalidate(client);
    const selected = await directory.data(client, id(2));
    assert.equal(selected.choice, '1');
    assert.equal(await directory.resolve(client, {choice: '1', directory_version: selected.directoryVersion}), id(2));
    await assert.rejects(directory.resolve(client, {choice: '1.5', directory_version: selected.directoryVersion}), /list changed/);
    await assert.rejects(directory.resolve(client, {choice: '500', directory_version: selected.directoryVersion}), /list changed/);
    rows = [{id: id(1), name: ' A\n\u0000B '}, {id: id(2), name: '😀'.repeat(100)}];
    directory.invalidate(client);
    const cleaned = await directory.load(client);
    assert.equal(cleaned.find(row => row.id === id(1)).name, 'AB');
    assert.ok(Buffer.byteLength(cleaned.find(row => row.id === id(2)).name) <= 120);
    directory.invalidate(client); fail = true;
    await assert.rejects(directory.resolve(client, {choice: '0'}), /unavailable/);
    fail = false;
    assert.equal((await directory.load(client)).length, 2, 'Failed reads do not poison the cache');
    rows = [{id: 'invalid', name: 'Invalid'}]; directory.invalidate(client);
    await assert.rejects(directory.load(client), /Invalid/);
  });
}

test('user directory excludes inactive members and rejects non-advancing pagination', async () => {
  const {UserDirectory} = await import('../.build/modules/shared/user-selector/directory.js');
  const directory = new UserDirectory();
  let loop = false;
  const client = {communityId: id(900),
    permission: {
      admin: async () => ({kind: 'members', rows: [
          {id: id(1), display_name: 'Active', state: 'active'},
          {id: id(2), display_name: 'Removed', state: 'removed'}], next_cursor: loop ? 'repeat' : null})
    }};
  assert.deepEqual(await directory.load(client), [{id: id(1), name: 'Active'}]);
  loop = true; directory.invalidate(client);
  await assert.rejects(directory.load(client), /pagination did not advance/);
});
