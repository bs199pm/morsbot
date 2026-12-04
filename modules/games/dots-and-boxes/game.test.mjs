import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture as gameFixture,id} from '../../../test/helpers/game-fixture.mjs';
import {initialBoard,play,score,result,botMove,boxEdges} from '../../../.build/modules/games/dots-and-boxes/rules.js';
const fixture = t => gameFixture(t,'dots_and_boxes');

test('closing a box scores for the closer and keeps their turn; shared edges can close two boxes', () => {
  let board = initialBoard();
  for (const edge of [0,12,3]) board = play(board,edge);
  const before = structuredClone(board);
  const closed = play(board,13);
  assert.deepEqual(board,before,'Rules do not mutate the previous board');
  assert.equal(closed.boxes[0],'O'); assert.equal(score(closed,'O'),1); assert.equal(closed.turn,'O');
  assert.equal(play(closed,1).turn,'X');
  assert.equal(play(closed,13),null);
  for (const invalid of [-1,24,'1',1.5,null]) assert.equal(play(closed,invalid),null);
  board = initialBoard();
  for (const edge of [0,3,12,1,4,14]) board.edges[edge]='O';
  const double = play(board,13);
  assert.deepEqual(double.boxes.slice(0,3),['X','X','']);
  assert.equal(score(double,'X'),2); assert.equal(double.turn,'X');
});

test('bot takes boxes and avoids offering a third side when safe edges exist', () => {
  const board=initialBoard(); board.edges[0]='X'; board.edges[12]='O';
  const before=structuredClone(board), edge=botMove(board);
  assert.deepEqual(board,before);
  assert.ok(![3,13].includes(edge));
  const next=play(board,edge);
  assert.ok(boxEdges.every(box=>box.filter(side=>next.edges[side]).length<3));
  board.edges[3]='X'; board.turn='O';
  assert.equal(botMove(board),13);
});

test('private bot match handles extra turns, finishes all boxes and survives restart/retry', async t => {
  const f=await fixture(t); await f.click('bot');
  assert.equal(f.posts.length,0);
  let multipleBotMoves=false;
  for (let step=0;step<24;step++) {
    const before=await f.state();
    if (before.stage==='finished') break;
    assert.equal(before.board.turn,'X');
    const move=await f.click('move',id(4),{edge:before.board.edges.indexOf('')});
    const after=await f.state();
    multipleBotMoves ||= after.board.edges.filter(Boolean).length-before.board.edges.filter(Boolean).length>2;
    f.restart(); await f.interact(move);
    assert.deepEqual(await f.state(),after);
  }
  const end=await f.state();
  assert.equal(end.stage,'finished'); assert.equal(end.board.edges.filter(Boolean).length,24);
  assert.equal(score(end.board,'X')+score(end.board,'O'),9); assert.ok(result(end.board));
  assert.ok(multipleBotMoves,'The bot continues after scoring a box');
  assert.equal((f.updates.at(-1).match(/disabled="disabled"/g)??[]).length,24);
});

test('public lobby, turn ownership, scoring, stale clicks and copied sources use persisted state', async t => {
  const f=await fixture(t); const invite=await f.click('human');
  assert.equal(f.posts.length,1); assert.equal(f.posts[0].options.text,undefined,'The public lobby is the game card without a duplicate caption');
  await f.click('join'); assert.equal((await f.state()).o,null);
  await f.click('join',id(5));
  const start=await f.state();
  await f.click('move',id(5),{edge:0}); await f.click('move',id(6),{edge:0});
  await f.interact(f.context({game:f.game,version:start.version,step:'move',edge:0},id(4),id(77)));
  assert.deepEqual(await f.state(),start);
  const first=await f.click('move',id(4),{edge:0});
  const after=await f.state();
  await f.interact(f.context({...first.options,edge:1},id(4),id(9)));
  assert.deepEqual(await f.state(),after,'Old revisions cannot add edges');
  for (let step=0;step<24;step++) {
    const before=await f.state(); if (before.stage==='finished') break;
    const turn=before.board.turn, actor=turn==='X'?id(4):id(5);
    await f.click('move',actor,{edge:before.board.edges.indexOf('')});
    const next=await f.state(), gained=score(next.board,turn)-score(before.board,turn);
    assert.equal(next.board.turn,gained?turn:turn==='X'?'O':'X');
  }
  const end=await f.state(); assert.equal(end.stage,'finished');
  assert.equal(score(end.board,'X')+score(end.board,'O'),9);
  await f.click('move',id(4),{edge:0}); assert.deepEqual(await f.state(),end);
  await f.interact(invite); assert.equal(f.posts.length,1);
});

test('failed delivery retries the exact committed response without replaying moves', async t => {
  const f=await fixture(t); await f.click('bot');
  const state=await f.state(), context=f.context({game:f.game,version:state.version,step:'move',edge:0});
  let html;
  context.update=async value=>{html=value;throw new Error('Disconnected');};
  await assert.rejects(f.interact(context),/Disconnected/);
  const committed=await f.state(); f.restart();
  context.update=async value=>{assert.equal(value,html);return {id:id(1)};};
  await f.interact(context); assert.deepEqual(await f.state(),committed);
});
