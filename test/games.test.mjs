import assert from 'node:assert/strict';
import test from 'node:test';
import {GamesModule} from '../.build/modules/games.js';
import {registeredGames} from '../.build/modules/games/catalog.js';
import {embedTree} from './helpers/embed-tree.mjs';
import {fixture, id} from './helpers/game-fixture.mjs';
import {slashCommands} from '@pulchra/standard-library/commands';
import {commandDefinitions} from '@pulchra/standard-library/commands';

const nodes = tree => [tree, ...tree.children.flatMap(nodes)];

test('/games registers with no arguments', () => {
  const module = new GamesModule(new URL('file:///unused/'));
  const command = commandDefinitions(slashCommands(module)).find(command => command.name === 'games');
  assert.deepEqual(command.options, []);
});

for (const Game of registeredGames.filter(Game=>!new Game(new URL('file:///unused/')).startOptions)) for (const mode of (new Game(new URL('file:///unused/')).singlePlayerOnly?['solo']:['bot', 'human'])) {
  test(`${new Game(new URL('file:///unused/')).title}: picker ${mode} starts directly`, async t => {
    const game = new Game(new URL('file:///unused/'));
    const module = new GamesModule(new URL('file:///unused/'));
    let tree;
    await module.games({replyPrivate:async response => {tree=embedTree(response.embedHtml);}});
    const button = nodes(tree).find(node => node.id === `${game.id}-${mode}`);
    assert.ok(button, 'Mode button must exist on the picker');
    if(mode==='solo'){
      assert.equal(button.attributes['aria-label'],`Play ${game.title}`);
      assert.ok(!nodes(tree).some(node=>node.id===`${game.id}-human`||node.id===`${game.id}-bot`),'Solo games start from the card without mode buttons');
    }
    assert.equal(button.action.id,`games.${game.id}`,'Use the native action pending lock');
    assert.equal(button.events,undefined,'Generic click events queue competing starts');
    assert.deepEqual(button.arguments, {step:'select',mode});
    const f = await fixture(t,game.id,button.arguments);
    const state = await f.state();
    assert.equal(state.mode,mode);
    if(mode!=='human')assert.ok(['setup','playing'].includes(state.stage));
    else assert.equal(state.stage,'lobby');
    assert.ok(f.updates.every(html => !html.includes('Choose your opponent')));
    assert.equal(f.posts.length,mode === 'human' ? 1 : 0);
    if (mode !== 'human') {
      if(mode==='bot')assert.equal(state.o.id,id(3));else assert.equal(state.o,null);
      const board=nodes(embedTree(f.updates.at(-1)));
      assert.deepEqual(board.filter(node=>node.image).map(node=>node.image.asset.member_id),mode==='solo'?[id(4)]:[id(4),id(3)]);
      const moves=board.filter(node=>node.tag==='button' && node.arguments.step==='move');
      assert.ok(moves.length);
      assert.ok(moves.every(node=>node.action?.id===`games.${game.id}`),'Moves use the native immediate pending state');
      assert.ok(moves.every(node=>!node.events));
    }
    else assert.match(f.posts[0].html,/Join game/);
    f.restart(); await f.interact(f.selected);
    assert.equal(f.posts.length,mode === 'human' ? 1 : 0,'Retry must not create another lobby');
  });
}

for (const registrations of [registeredGames,[]]) test('game picker and callbacks follow the registration list ('+registrations.length+' games)',async () => {
  const module=new GamesModule(new URL('../.test-output/test-fixtures/unused-game-state/',import.meta.url),registrations);
  const titles=registrations.map(Game=>new Game(new URL('file:///unused/')).title);
  assert.deepEqual(module.choices.map(game=>game.title),titles);
  assert.deepEqual(Object.keys(module.interactions),module.choices.map(game=>game.action.id));
  let html, tree;
  await module.games({replyPrivate:async response=>{html=response.embedHtml; tree=embedTree(html);}});
  const text = node => node.text + node.children.map(text).join('');
  assert.ok(Buffer.byteLength(JSON.stringify({text:'Games: choose a game to play.',embedHtml:html}))<30000,'Picker leaves room for the signed private reply envelope');
  for(const game of module.choices) {assert.ok(text(tree).includes(game.title)); assert.ok(html.includes(game.action.id));}
  if(!registrations.length)assert.match(html,/No games are configured yet/);
});
