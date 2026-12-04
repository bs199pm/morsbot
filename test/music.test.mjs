import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {MusicModule} from '../.build/modules/music.js';
import {slashCommands} from '@pulchra/standard-library/commands';
import {embedTree, updateTree} from './helpers/embed-tree.mjs';
const id = n => n.toString(16).padStart(64, '0');
const nodes = tree => [tree, ...tree.children.flatMap(nodes)];

test('an unavailable music leave reports the failure without stopping community commands', async t => {
  const directory = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'music-test-')) + path.sep);
  t.after(() => rm(directory, {recursive: true, force: true}));
  await mkdir(new URL(`${id(1)}/`, directory));
  await writeFile(new URL(`${id(1)}/settings.json`, directory), JSON.stringify({enabled:true,channelId:id(2)}));
  let attempts=0;
  const module = new MusicModule(directory, async () => ({close:async()=>{},join:async()=>({closed:false, close:async()=>{
    if (++attempts===1) throw Object.assign(new Error('Host API returned 503'), {status:503});
  }})}));
  const replies=[];
  const context={client:{communityId:id(1)},channelId:id(2),replyPrivate:async text=>replies.push(text)};
  await module.join(context);
  await assert.doesNotReject(module.leave(context));
  assert.match(replies.at(-1), /could not confirm.*leave/i);
  await module.leave(context);
  assert.equal(attempts,2);
  assert.match(replies.at(-1), /Stopped music and left/);
});

test('music settings persist; join from another channel uses the configured channel; disable and leave stop the call', async t => {
  const directory = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'music-test-')) + path.sep);
  t.after(() => rm(directory, {recursive: true, force: true}));
  const joins = [], replies = []; let stops = 0, tree;
  const launch = async (client, channel) => {joins.push(channel); return {closed: false, close: async () => {stops++;}};};
  const prepare = async () => ({join:launch,close:async()=>{}});
  let module = new MusicModule(directory, prepare);
  const client = {communityId: id(1), channel: {listCommunity: async () => ({channels: [{id: id(2), name: 'default'}, {id: id(3), name: 'here'}], nextCursor: null})}};
  const context = {client, channelId: id(3), replyPrivate: async value => {replies.push(value); if (value.embedHtml) tree = embedTree(value.embedHtml);}};
  assert.deepEqual(slashCommands(module).map(c => c.name), ['music', 'music join', 'music leave']);
  await module.join(context); assert.equal(joins.length, 0); assert.match(replies.at(-1), /disabled/);
  const save = async enabled => {
    await module.manage(context);
    const fields = Object.fromEntries(nodes(tree).filter(n => n.field).map(n => [n.field.name, n.field.value ?? '']));
    await module.update({...context, options: {...fields, enabled, choice: '-1', channel: id(2)}, update: async value => {tree = updateTree(tree, value);}});
  };
  await save(true);
  module = new MusicModule(directory, prepare);
  const join = slashCommands(module).find(command => command.name === 'music join');
  await Promise.all([join.execute(context), join.execute(context)]);
  assert.deepEqual(joins, [id(2)]);
  assert.match(replies.at(-1), /already playing in the configured music channel/);
  await module.leave(context); assert.equal(stops, 0);
  await save(false); assert.equal(stops, 1);
  await module.join(context); assert.equal(joins.length, 1);
  await save(true); await module.join(context); await module.leave({...context, channelId: id(2)}); assert.equal(stops, 2);
});

test('enabled module prepares one player before readiness, reuses it after leave, and closes it on shutdown', async t => {
  const directory = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'music-test-')) + path.sep);
  t.after(() => rm(directory, {recursive: true, force: true}));
  await mkdir(new URL(`${id(1)}/`, directory));
  await writeFile(new URL(`${id(1)}/settings.json`, directory), JSON.stringify({enabled:true,channelId:id(2)}));
  let prepares=0, joins=0, leaves=0;
  let finishClose;
  const closed = new Promise(resolve => {finishClose=resolve;});
  const module = new MusicModule(directory, async () => {
    prepares++;
    return {close:async()=>finishClose(),join:async()=>{joins++;return {closed:false,close:async()=>{leaves++;}};}};
  });
  const client={communityId:id(1)}, controller=new AbortController();
  await module.start(client,{signal:controller.signal});
  assert.equal(prepares,1); assert.equal(joins,0);
  const context={client,channelId:id(2),replyPrivate:async()=>{}};
  await module.join(context); await module.leave(context); await module.join(context);
  assert.equal(prepares,1); assert.equal(joins,2); assert.equal(leaves,1);
  controller.abort(); await closed; assert.equal(leaves,2);
});

test('music join requires a configured channel instead of falling back to the invoking channel', async t => {
  const directory = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'music-test-')) + path.sep);
  t.after(() => rm(directory, {recursive: true, force: true}));
  await mkdir(new URL(`${id(1)}/`, directory));
  await writeFile(new URL(`${id(1)}/settings.json`, directory), JSON.stringify({enabled:true,channelId:''}));
  let launches = 0, reply;
  const module = new MusicModule(directory, async () => {launches++; throw new Error('Unexpected call launch');});
  await slashCommands(module).find(command => command.name === 'music join').execute({
    client:{communityId:id(1)}, channelId:id(3), replyPrivate:async value => {reply=value;},
  });
  assert.equal(launches, 0);
  assert.match(reply, /configure.*channel.*\/music/i);
});
