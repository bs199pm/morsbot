import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {EmbedComponent, renderEmbed} from '@pulchra/standard-library/embeds';
import {DropdownEmbed} from '../.build/modules/shared/dropdown/dropdown.embed.js';
import {dropdown, dropdownScript, dropdownPresentation} from '../.build/modules/shared/dropdown/dropdown.js';
import {embedTree} from './helpers/embed-tree.mjs';
import {embedNodes, runLocalEmbedScript} from './helpers/local-embed-script.mjs';

async function card(t, configs) {
  const directory = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'dropdown-')) + path.sep);
  t.after(() => rm(directory, {recursive: true, force: true}));
  await writeFile(new URL('card.html', directory), '<div [script]="script" [presentation]="presentation">@for (config of configs; track config.id) {<embed-dropdown [config]="config" />}<button [action]="action">Save</button></div>');
  class Card {
    configs = configs;
    script = dropdownScript(...configs);
    presentation = {keyframes: {}, rules: dropdownPresentation(...configs)};
    action = {id: 'test.save', required_permissions: '0'};
  }
  EmbedComponent({baseUrl: new URL('card.js', directory).href, templateUrl: './card.html', imports: [DropdownEmbed]})(Card);
  let tree = embedTree(await renderEmbed(Card));
  const node = id => embedNodes(tree).find(n => n.id === id);
  const values = () => Object.fromEntries(embedNodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value ?? '']));
  const event = (id, type = 'click', extra = {}) => {
    // Inputs already contain their edited value when the host invokes the script.
    for (const [name, value] of Object.entries(extra)) embedNodes(tree).find(n => n.field?.name === name).field.value = value;
    const result = runLocalEmbedScript(tree, {id, type, values: values()}); tree = result.tree; return result;
  };
  return {node, values, event, tree: () => tree};
}

test('shared dropdown handles arbitrary values, large searchable lists, empty results and local selection', async t => {
  const options = Array.from({length: 100}, (_, i) => ({value: `item:${i}`, label: `Choice ${i}`}));
  options[99].label = 'Tea & <coffee> "special"';
  const f = await card(t, [dropdown({id: 'drink', name: 'drink', label: 'Drink', options, value: 'item:1'})]);
  assert.equal(f.event('drink-trigger').submit, false);
  assert.equal(f.node('drink-popup').styles.display, 'flex');
  assert.equal(f.event('drink-query', 'input', {drink_query: 'SPECIAL'}).submit, false);
  assert.equal(f.node('drink-option-0').children[0].text, options[99].label);
  assert.equal(f.event('drink-option-0').submit, false);
  assert.equal(f.values().drink, 'item:99'); assert.equal(f.node('drink-popup').styles.display, 'none');
  assert.equal(f.node('drink-trigger').children[0].text, options[99].label);
  f.event('drink-trigger'); f.event('drink-query', 'input', {drink_query: 'missing'});
  assert.equal(f.node('drink-results').children[0].text, 'No matching options.');
  assert.equal(f.node('drink-option-0').styles.display, 'none');
  assert.equal(f.event('drink-option-0').submit, false); assert.equal(f.values().drink, 'item:99');
});

test('multiple dropdowns isolate their fields, close the other menu, and submit only an action-backed selection', async t => {
  const options = [{value: 'a', label: 'Alpha'}, {value: 'b', label: 'Beta'}];
  const f = await card(t, [dropdown({id: 'first-choice', name: 'first', label: 'First', options, value: 'a'}),
    dropdown({id: 'second', name: 'second_value', label: 'Second', options, value: 'b', action: {id: 'test.choose', required_permissions: '0'}})]);
  assert.equal(f.event(null, 'mount').submit, false);
  f.event('first-choice-trigger'); assert.equal(f.node('first-choice-popup').styles.display, 'flex');
  f.event('second-trigger'); assert.equal(f.node('first-choice-popup').styles.display, 'none');
  assert.equal(f.event('second-option-0').submit, true);
  assert.equal(f.values().first, 'a'); assert.equal(f.values().second_value, 'a');
  assert.equal(f.node('second-option-0').action.id, 'test.choose');
});

test('empty dropdown has a useful message and duplicate values or conflicting names are rejected', async t => {
  const empty = dropdown({id: 'empty', name: 'empty_value', label: 'Empty', options: []});
  const f = await card(t, [empty]);
  f.event('empty-trigger'); assert.equal(f.node('empty-results').children[0].text, 'No options available.');
  assert.throws(() => dropdown({...empty, options: [{value: 'a', label: 'A'}, {value: 'a', label: 'Again'}]}), /unique/);
  assert.throws(() => dropdown({...empty, value: 'unknown'}), /match an option/);
  assert.throws(() => dropdownScript(empty, {...empty, id: 'another'}), /unique/);
});
