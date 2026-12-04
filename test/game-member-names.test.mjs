import assert from 'node:assert/strict';
import test from 'node:test';
import {writeFile} from 'node:fs/promises';
import {registeredGames} from '../.build/modules/games/catalog.js';
import {fixture, id} from './helpers/game-fixture.mjs';
import {embedTree} from './helpers/embed-tree.mjs';

const text = node => node.text + node.children.map(text).join('');
const nodes = node => [node, ...node.children.flatMap(nodes)];
const members = html => nodes(embedTree(html)).filter(node => node.tag === 'member-name').map(node => node.attributes['data-member-id']);
const save = (f, state) => writeFile(new URL(`${id(1)}/${f.game}.json`, f.directory), JSON.stringify(state));

// Wordle has no player-name panel.
for (const Game of registeredGames.filter(Game => new Game(new URL('file:///unused/')).id !== 'wordle')) {
  const game = new Game(new URL('file:///unused/'));
  test(`${game.title}: player identities use the native member renderer`, async t => {
    const f = await fixture(t, game.id, {step: 'select', mode: game.singlePlayerOnly ? 'solo' : 'bot'});
    assert.deepEqual([...new Set(members(f.updates.at(-1)))], game.singlePlayerOnly ? [id(4)] : [id(4), id(3)]);
    for (const member of nodes(embedTree(f.updates.at(-1))).filter(node => node.tag === 'member-name')) {
      assert.equal(member.styles.display, 'inline-block', 'Native names must fit inline captions and existing player panels');
    }
    if (!game.singlePlayerOnly) {
      const human = await fixture(t, game.id, {step: 'select', mode: 'human'});
      assert.deepEqual([...new Set(members(human.posts[0].html))], [id(4)], 'The waiting opponent must not render an empty member ID');
      assert.match(text(embedTree(human.posts[0].html)), /Waiting for player/);
      if (game.id !== 'battleship') {
        assert.ok(!text(embedTree(human.posts[0].html)).includes('is looking for an opponent'), 'The player panel supplies the name without a duplicate invitation sentence');
        await human.click('join', id(5));
        assert.deepEqual([...new Set(members(human.updates.at(-1)))], [id(4), id(5)]);
      }
    }
  });
  test(`${game.title}: saved Member label becomes the real name without changing the match`, async t => {
    const f = await fixture(t, game.id, {step: 'select', mode: game.singlePlayerOnly ? 'solo' : 'bot'});
    const before = await f.state();
    before.x.name = 'Member';
    before.last.html = before.last.html.replaceAll('Ada', 'Member');
    await save(f, before);
    const reads = [];
    f.client.member.getName = async member => {reads.push(member); return 'Ada <Lovelace> & Co';};
    f.restart();
    // A retried old action must still send its exact recorded response.
    await f.interact(f.selected);
    assert.equal(f.updates.at(-1), before.last.html);
    assert.deepEqual(reads, []);
    // A fresh click on the old card refreshes it without replaying a game move.
    await f.click('refresh', id(4), {version: -1});
    const html = f.updates.at(-1);
    assert.ok(members(html).includes(id(4)), 'The display name resolves from the member ID');
    const avatar = nodes(embedTree(html)).find(node => node.image?.asset.member_id === id(4));
    assert.equal(avatar.image.alt, 'Ada <Lovelace> & Co', 'Cached names still label the avatar accessibly');
    assert.ok(!html.includes('<Lovelace>'), 'Member names must remain escaped text');
    const after = await f.state();
    assert.equal(after.x.name, 'Ada <Lovelace> & Co');
    assert.deepEqual({...after, x: before.x}, before, 'Name refresh must preserve the entire match and retry response');
    assert.deepEqual(reads, [id(4)], 'Do not fetch the bot name');
    f.restart();
    await f.click('refresh', id(4), {version: -1});
    assert.deepEqual(reads, [id(4)], 'Persist the replacement instead of fetching it on every click');
  });
}

test('both human player placeholders refresh, and an unavailable lookup can retry later', async t => {
  const f = await fixture(t, 'tic_tac_toe', {step: 'select', mode: 'human'});
  await f.click('join', id(5));
  const before = await f.state();
  before.x.name = 'Member'; before.o.name = 'Member';
  await save(f, before);
  f.client.member.getName = async () => {throw new Error('Member directory unavailable');};
  await f.click('refresh', id(4), {version: -1});
  assert.deepEqual(await f.state(), before);
  f.client.member.getName = async member => member === id(4) ? 'Ada' : 'Ben';
  await f.click('refresh', id(4), {version: -1});
  const after = await f.state();
  assert.deepEqual([after.x.name, after.o.name], ['Ada', 'Ben']);
  assert.deepEqual([...new Set(members(f.updates.at(-1)))], [id(4), id(5)]);
});

for (const kind of ['chess', 'checkers', 'filler', 'quoridor']) {
  test(`${kind}: winner text renders the winning member`, async t => {
    const f = await fixture(t, kind, {step:'select', mode:'human'});
    await f.click('join', id(5));
    const state = await f.state();
    state.stage = 'finished';
    if (kind === 'chess') state.board = {moves:['f3','e5','g4','Qh4#']};
    if (kind === 'checkers') {state.board.cells = Array(64).fill(''); state.board.cells[1] = 'm'; state.board.turn = 'w';}
    if (kind === 'filler') state.board.owners.fill(1);
    if (kind === 'quoridor') state.board.pawns[1] = 76;
    await save(f, state);
    await f.click('refresh', id(4), {version:-1});
    const result = nodes(embedTree(f.updates.at(-1))).find(node => node.tag === 'p' && text(node).includes('wins!'));
    assert.ok(result, 'Show the winner announcement');
    assert.deepEqual(nodes(result).filter(node => node.tag === 'member-name').map(node => node.attributes['data-member-id']), [id(5)]);
  });
}
