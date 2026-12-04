import assert from 'node:assert/strict';
import test from 'node:test';
import {renderEmbed} from '@pulchra/standard-library/embeds';
import {CategoryDirectory} from '../.build/modules/shared/category-selector/directory.js';
import {TrialSettingsEmbed} from '../.build/modules/trials/settings.embed.js';
import {trialsSettingsScript} from '../.build/modules/trials/settings.script.js';
import {embedTree} from './helpers/embed-tree.mjs';
import {embedNodes, runLocalEmbedScript} from './helpers/local-embed-script.mjs';

const id = n => n.toString(16).padStart(64, '0');
function fixture(rows) {
  let reads = 0;
  const client = {communityId: id(900),
    community: {
      query: async query => {
        assert.equal(query.kind, 'channel_groups'); reads++;
        const offset = Number(query.args.page.cursor ?? 0);
        return {kind: 'channel_groups', args: {value: {rows: rows.slice(offset, offset + 100).map(row => ({channel_group_id: `channel_group05_${row.id}`, name: row.name})),
              next_cursor: offset + 100 < rows.length ? String(offset + 100) : null}}};
      }
    }};
  return {client, directory: new CategoryDirectory(), reads: () => reads};
}

test('shared category picker searches all pages locally alongside the channel picker and rejects stale selections', async () => {
  const rows = Array.from({length: 200}, (_, i) => ({id: id(i + 1), name: `Category ${i + 1}`}));
  const f = fixture(rows), data = await f.directory.data(f.client, '');
  let tree = embedTree(await renderEmbed(TrialSettingsEmbed, {categoryDirectoryVersion: data.directoryVersion,
    script: trialsSettingsScript(['general', 'review'], (await f.directory.load(f.client)).map(r => r.name))}));
  const node = name => embedNodes(tree).find(n => n.id === name);
  const values = () => Object.fromEntries(embedNodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value ?? '']));
  const local = (element, type = 'click', extra = {}) => {
    const result = runLocalEmbedScript(tree, {id: element, type, values: {...values(), ...extra}});
    assert.equal(result.submit, false); tree = result.tree;
  };
  local(null, 'mount');
  local('channel-trigger'); local('choose-1');
  assert.equal(node('channel-choice').field.value, '1');
  local('category-trigger');
  local('category-query', 'input', {category_query: 'category 199'});
  assert.equal(node('category-choose-0').children[0].text, 'Category 199');
  local('category-choose-0', 'click', {category_query: 'category 199'});
  assert.equal(node('category-trigger').children[0].text, 'Category 199');
  assert.equal(node('category-popup').styles.display, 'none');
  local(null, 'mount');
  assert.equal(node('channel-choice').field.value, '1', 'Category actions preserve the channel selection');
  assert.equal(await f.directory.resolve(f.client, values()), id(199));
  assert.equal(f.reads(), 2, 'Searching and selecting require no server requests');
  const draft = values(); rows[198].name = 'Renamed category'; f.directory.invalidate(f.client);
  await assert.rejects(f.directory.resolve(f.client, draft), /category list changed/);
  local('category-query', 'input', {category_query: 'missing'});
  assert.equal(node('category-results').children[0].text, 'No matching categories.');
});

test('category directory distinguishes duplicate names, removed selections, empty lists and malformed pages', async () => {
  const rows = [{id: id(2), name: 'Trials'}, {id: id(1), name: 'Trials'}], f = fixture(rows);
  const data = await f.directory.data(f.client, id(2));
  assert.equal(await f.directory.resolve(f.client, {category_choice: data.choice, category_directory_version: data.directoryVersion}), id(2));
  rows.length = 0; f.directory.invalidate(f.client);
  assert.equal((await f.directory.data(f.client, id(2))).categoryLabel, 'Unavailable category');
  await assert.rejects(f.directory.resolve(f.client, {category_choice: data.choice, category_directory_version: data.directoryVersion}), /list changed/);
  const empty = await f.directory.data(f.client, '');
  let tree = embedTree(await renderEmbed(TrialSettingsEmbed, {script: trialsSettingsScript([], [])}));
  tree = runLocalEmbedScript(tree, {id: null, type: 'mount', values: {}}).tree;
  assert.equal(embedNodes(tree).find(n => n.id === 'category-results').children[0].text, 'No categories available.');
  assert.equal(empty.choice, '-1');
  rows.push({id: 'invalid', name: 'Invalid'}); f.directory.invalidate(f.client);
  await assert.rejects(f.directory.load(f.client), /Invalid category/);
  rows[0].id = id(1); assert.equal((await f.directory.load(f.client)).length, 1, 'Failed reads are not cached');
  f.directory.invalidate(f.client);
  f.client.community.query = async () => ({kind: 'channel_groups', args: {value: {rows: [], next_cursor: 'repeat'}}});
  await assert.rejects(f.directory.load(f.client), /pagination did not advance/);
});
