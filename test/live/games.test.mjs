import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, rm, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {channelClient, newOperationId, HostApiError} from '@pulchra/standard-library';
import {registerCommands, slashCommands, createCommandsHandler} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {embedVisible} from '../../node_modules/@pulchra/standard-library/src/generated/embed-runtime.mjs';
import {GamesModule} from '../../.build/modules/games.js';
import {createFixture} from './fixture.mjs';

const nodes = node => [node, ...node.children.flatMap(nodes)];
async function until(read, accepts, label) {
  const deadline = Date.now() + 30000;
  while (true) {
    const value = await read();
    if (accepts(value)) return value;
    assert.ok(Date.now() < deadline, `Timed out: ${label}`);
    await delay(200);
  }
}

test('native /games 2p selection posts one lobby, updates the picker and admits another player', {timeout:240000}, async t => {
  const {owner, bot, user, channelId} = await createFixture(t, {grantUserRole:false});
  const client = channelClient(bot.client, channelId);
  const directory = pathToFileURL((await mkdtemp(path.join(tmpdir(), 'morsbot-live-games-'))) + path.sep);
  t.after(() => rm(directory, {recursive:true, force:true}));
  let games = new GamesModule(directory);
  const commands = slashCommands(games);
  const revision = await registerCommands(client, commands);
  await until(() => owner.client.command.request({kind:'catalog', channel_id:channelId}),
    page => page.rows.some(row => row.id === revision), 'command catalog replication');
  const invocation = newOperationId();
  await owner.client.command.request({kind:'write', operation_id:invocation, channel_id:channelId,
    action:{kind:'invoke', bot:client.authorId, catalog_revision:revision, name:'games', arguments:{}, expires_at_ms:Date.now()+45000}});
  const pending = await until(() => client.command.request({kind:'pending', channel_id:channelId}),
    page => page.rows.some(row => row.id === invocation), '/games delivery');
  await createCommandsHandler(client, commands, revision)(pending);
  const picker = await until(() => owner.client.command.request({kind:'status', invocation_id:invocation}),
    value => value.state === 'completed', 'private picker');
  const warnings = [];
  const dispatch = () => createInteractionsHandler(client, games.interactions, {log:message=>warnings.push(message)});
  async function click(actor, post, tree, controlId) {
    const control = nodes(tree).find(node => node.id === controlId);
    assert.ok(control, controlId);
    const event = control.action ? {} : {element:controlId, event:'click'};
    const action = control.action ?? control.events.click;
    const buttons = nodes(tree).filter(node => node.tag === 'button');
    const id = newOperationId();
    await actor.command.request({kind:'write', operation_id:id, channel_id:channelId,
      action:{kind:'interact', bot:client.authorId, action_id:action.id,
        source:{post_id:post, revision:tree.revision, button:control.action ? buttons.indexOf(control) : 0, ...event},
        arguments:control.arguments, expires_at_ms:Date.now()+900000}});
    const page = await until(() => client.command.request({kind:'pending_interactions', channel_id:channelId}),
      value => value.rows.some(row => row.id === id), `${controlId} delivery`);
    return {id, page:{...page, rows:page.rows.filter(row=>row.id===id)}};
  }
  const selected = await click(owner.client, picker.response_id, picker.response_embed, 'tic_tac_toe-human');
  // Reproduce the old operation-ID collision against the actual installed host.
  await assert.rejects(client.message.sendEmbed('<div>Lobby collision probe</div>', {operationId:selected.id}),
    error => error instanceof HostApiError && error.status === 409);
  await dispatch()(selected.page);
  assert.deepEqual(warnings, []);
  const stateFile = new URL(`${client.communityId}/${selected.id}.json`, directory);
  const state = JSON.parse(await readFile(stateFile, 'utf8'));
  assert.equal(state.stage, 'lobby');
  assert.notEqual(state.publicPost, selected.id);
  const posted = await until(() => owner.client.command.request({kind:'status', invocation_id:invocation}),
    value => JSON.stringify(value.response_embed).includes('Lobby posted'), 'picker acknowledgement');
  assert.ok(posted.response_embed);
  const publicEmbed = async actor => (await actor.command.request({kind:'embeds', channel_id:channelId, post_ids:[state.publicPost]})).rows[0]?.embed;
  const lobby = await until(() => publicEmbed(user.client), value => value && nodes(value).some(node=>node.id==='join-game'), 'public lobby replication');
  games = new GamesModule(directory);
  await dispatch()(selected.page);
  const posts = (await client.message.list()).messages.filter(message=>message.id===state.publicPost);
  assert.equal(posts.length, 1, 'restart/replay must preserve one lobby');
  const ownerLobby=await until(() => publicEmbed(owner.client), value=>value && nodes(value).some(node=>node.id==='join-game'), 'creator lobby replication');
  const joinRule=nodes(ownerLobby).find(node=>node.id==='join-game').visibility;
  const viewer=member_id=>({member_id,role_ids:[],permissions:'0'});
  assert.equal(embedVisible(joinRule,viewer(owner.client.authorId)),false,'creator must not see Join game');
  assert.equal(embedVisible(joinRule,viewer(user.client.authorId)),true,'other member can see Join game');
  const selfJoin=await click(owner.client,state.publicPost,ownerLobby,'join-game');
  await dispatch()(selfJoin.page);
  assert.equal(JSON.parse(await readFile(stateFile,'utf8')).o,null,'forged self-join cannot occupy the opponent slot');
  await mkdir(new URL('../../.test-output/test-results/',import.meta.url),{recursive:true});
  await writeFile(new URL('../../.test-output/test-results/game-lobby.json',import.meta.url),JSON.stringify({
    tree:ownerLobby,creator:owner.client.authorId,other:user.client.authorId,
  }));
  const userCatalog=await user.client.command.request({kind:'catalog',channel_id:channelId});
  assert.equal(userCatalog.can_use,false,'Everyone must still lack slash command access');
  await assert.rejects(user.client.command.request({kind:'write',operation_id:newOperationId(),channel_id:channelId,
    action:{kind:'invoke',bot:client.authorId,catalog_revision:revision,name:'games',arguments:{},expires_at_ms:Date.now()+45000}}),
    error=>error instanceof HostApiError && error.status===403,'Slash commands remain denied');
  const joined = await click(user.client, state.publicPost, lobby, 'join-game');
  await dispatch()(joined.page);
  assert.deepEqual(warnings, []);
  const playing = JSON.parse(await readFile(stateFile, 'utf8'));
  assert.equal(playing.stage, 'playing');
  assert.equal(playing.o.id, user.client.authorId);
  await until(()=>user.client.command.request({kind:'status',invocation_id:joined.id}),
    value=>value.state==='completed' && value.response_id!==null,'second player join confirmation');
  await until(() => publicEmbed(user.client), value=>value?.attributes?.['data-stage']==='playing', 'playing board replication');
  t.diagnostic('Verified creator-hidden Join game, rejected self-join, confirmed second-player join with Everyone only, and independently denied slash commands.');
});
