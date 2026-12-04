import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture as gameFixture,id} from '../../../test/helpers/game-fixture.mjs';
import * as connectFour from '../../../.build/modules/games/connect-four/rules.js';
const fixture = t => gameFixture(t,'connect_four');

test('Connect 4 private bot game applies gravity, rejects invalid moves and survives retry', async t => {
  const f=await fixture(t);
  assert.match(f.updates[0],/>Connect 4</);
  await f.click('bot');
  const move=await f.click('move',id(4),{column:0});
  const played=await f.state();
  assert.equal(played.board.length,42);
  assert.equal(played.board[35],'X');
  assert.equal(played.board.filter(c=>c==='O').length,1);
  assert.equal(f.posts.length,0);
  f.restart(); await f.interact(move);
  for (const column of [-1,7,'1',1.5,null]) await f.click('move',id(4),{column});
  await f.click('move',id(5),{column:1});
  await f.interactAs(f.context({game:f.game,version:played.version,step:'move',cell:1}),'unregistered_game');
  assert.deepEqual(await f.state(),played);
});

test('Connect 4 public Join lobby enforces turns and finishes four in a column', async t => {
  const f=await fixture(t);
  await f.click('human');
  assert.equal(f.posts[0].options.text,undefined,'The public lobby is the game card without a duplicate caption');
  await f.click('join'); assert.equal((await f.state()).o,null);
  await f.click('join',id(5));
  const start=await f.state();
  await f.click('move',id(5),{column:0});
  await f.click('move',id(6),{column:0});
  assert.deepEqual(await f.state(),start);
  for (const [i,column] of [0,1,0,1,0,1,0].entries()) await f.click('move',id(i%2?5:4),{column});
  const won=await f.state();
  assert.equal(connectFour.result(won.board),'X');
  assert.equal(won.stage,'finished');
  assert.match(f.updates.at(-1),/Ada wins! \(Red\)/);
  assert.equal((f.updates.at(-1).match(/disabled="disabled"/g) ?? []).length,7);
  await f.click('move',id(5),{column:2});
  assert.deepEqual(await f.state(),won);
});

test('Connect 4 full columns reject moves without advancing the turn', async t => {
  const f=await fixture(t); await f.click('human'); await f.click('join',id(5));
  for (let i=0;i<6;i++) await f.click('move',id(i%2?5:4),{column:0});
  const full=await f.state();
  assert.equal(full.stage,'playing');
  assert.equal(connectFour.landing(full.board,0),null);
  assert.equal((f.updates.at(-1).match(/disabled="disabled"/g) ?? []).length,1);
  await f.click('move',id(4),{column:0});
  assert.deepEqual(await f.state(),full);
});

test('Connect 4 detects every win direction, draws and avoids wrapping across rows', () => {
  for (const line of [[35,36,37,38],[0,7,14,21],[0,8,16,24],[6,12,18,24]]) {
    for (const mark of ['X','O']) {
      const board=Array(42).fill(''); for (const cell of line) board[cell]=mark;
      assert.equal(connectFour.result(board),mark);
      assert.equal(connectFour.botMove(board),null);
    }
  }
  const wrapped=Array(42).fill(''); for (const cell of [5,6,7,8]) wrapped[cell]='X';
  assert.equal(connectFour.result(wrapped),null);
  const draw=['XXOOXXO','OOXXOOX','XXOOXXO','OOXXOOX','XXOOXXO','OOXXOOX'].join('').split('');
  assert.equal(connectFour.result(draw),'draw');
  assert.equal(connectFour.botMove(draw),null);
});

test('Connect 4 bot takes an immediate win and blocks an immediate loss without mutating input', () => {
  for (const threat of ['X','O']) {
    const board=Array(42).fill(''); board[35]=board[36]=board[37]=threat;
    const original=[...board];
    assert.equal(connectFour.botMove(board),38);
    assert.deepEqual(board,original);
  }
});
