import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,id} from '../../../test/helpers/game-fixture.mjs';
import {initialBoard,position,play,botMove} from '../../../.build/modules/games/checkers/rules.js';
import {writeFile} from 'node:fs/promises';

test('checkers picker starts a private game; selection, bot reply and retry persist',async t=>{
  const f=await fixture(t,'checkers',{step:'select',mode:'bot'});
  await f.click('move',id(4),{cell:40});
  assert.equal((await f.state()).selected,40);
  const move=await f.click('move',id(4),{cell:33});
  const state=await f.state(); assert.equal(state.board.cells[33],'M'); assert.equal(state.board.turn,'w');
  f.restart(); await f.interact(move); assert.deepEqual(await f.state(),state);
  await f.click('move',id(5),{cell:42}); assert.deepEqual(await f.state(),state);
});
test('checkers public turns, invalid moves, stale clicks and failed delivery preserve authoritative state',async t=>{
  const f=await fixture(t,'checkers',{step:'select',mode:'human'});await f.click('join',id(5));
  const start=await f.state();
  await f.click('move',id(5),{cell:40});assert.deepEqual(await f.state(),start);
  await f.click('move',id(4),{cell:40});const selected=await f.state();
  await f.click('move',id(4),{cell:0});assert.deepEqual(await f.state(),selected);
  const c=f.context({game:f.game,version:selected.version,step:'move',cell:33},id(4),id(9));
  c.update=async()=>{throw new Error('Disconnected');};await assert.rejects(f.interact(c),/Disconnected/);
  const committed=await f.state(); f.restart(); c.update=async()=>({id:id(1)});await f.interact(c);
  assert.deepEqual(await f.state(),committed);
  await f.interact(f.context({game:f.game,version:selected.version,step:'move',cell:17},id(5),id(9)));
  assert.deepEqual(await f.state(),committed);
  await f.click('move',id(5),{cell:17});await f.click('move',id(5),{cell:24});assert.equal((await f.state()).board.turn,'w');
});
test('checkers mandatory jumps, chained captures, kings and blocked wins',()=>{
  const b=initialBoard(); assert.equal(position(b).moves.length,7);
  b.cells.fill(''); b.cells[42]='M'; b.cells[33]='m'; b.cells[17]='m'; b.cells[7]='m';
  assert.equal(play(b,{from:42,to:35}),null);
  const next=play(b,{from:42,to:24}); assert.equal(next.forced,24); assert.equal(next.turn,'w');
  assert.equal(next.cells[33],''); assert.equal(play(next,{from:24,to:10}).cells[17],'');
  b.cells.fill(''); b.cells[17]='M'; b.cells[10]='m'; b.cells[12]='m';
  const king=play(b,{from:17,to:3}); assert.equal(king.cells[3],'K'); assert.equal(king.turn,'b'); assert.equal(king.forced,null);
  b.cells.fill(''); b.cells[1]='M'; b.cells[62]='m'; assert.equal(position(b).end,'b');
  const start=initialBoard(),copy=structuredClone(start); assert.ok(play(start,botMove(start))); assert.deepEqual(start,copy);
});
test('checkers callback keeps selection and turn through a mandatory capture chain',async t=>{
  const f=await fixture(t,'checkers',{step:'select',mode:'human'});await f.click('join',id(5));
  const s=await f.state();s.board.cells.fill('');s.board.cells[42]='M';s.board.cells[33]='m';s.board.cells[17]='m';s.board.cells[7]='m';
  await writeFile(new URL(`${id(1)}/${f.game}.json`,f.directory),JSON.stringify(s));
  await f.click('move',id(4),{cell:42});const move=await f.click('move',id(4),{cell:24});
  const first=await f.state();assert.equal(first.selected,24);assert.equal(first.board.turn,'w');
  assert.equal(first.board.cells[33],'');f.restart();await f.interact(move);assert.deepEqual(await f.state(),first);
  await f.click('move',id(5),{cell:7});assert.deepEqual(await f.state(),first);
  await f.click('move',id(4),{cell:10});const next=await f.state();assert.equal(next.board.cells[17],'');assert.equal(next.board.turn,'b');
});
