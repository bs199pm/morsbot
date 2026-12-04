import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,id} from '../../../test/helpers/game-fixture.mjs';
import {initialBoard,position,play,engine,botMove} from '../../../.build/modules/games/chess/rules.js';
import {ChessGame} from '../../../.build/modules/games/chess/game.js';
import {writeFile} from 'node:fs/promises';

test('chess picker starts a private game; piece selection, bot reply and retry persist',async t=>{
  const f=await fixture(t,'chess',{step:'select',mode:'bot'});
  assert.equal((await f.state()).stage,'playing');
  await f.click('move',id(4),{cell:52});
  assert.equal((await f.state()).selected,52);
  const move=await f.click('move',id(4),{cell:36});
  const state=await f.state();
  assert.equal(state.board.moves.length,2); assert.equal(engine(state.board).get('e4').type,'p');
  f.restart(); await f.interact(move); assert.deepEqual(await f.state(),state);
  await f.click('move',id(5),{cell:51}); assert.deepEqual(await f.state(),state);
});
test('chess public match enforces actors and versions, reaches mate, and does not repost on retry',async t=>{
  const f=await fixture(t,'chess',{step:'select',mode:'human'});
  await f.click('join'); assert.equal((await f.state()).o,null);
  await f.click('join',id(5));
  const start=await f.state();
  await f.click('move',id(6),{cell:52}); assert.deepEqual(await f.state(),start);
  await f.interact(f.context({game:f.game,version:start.version,step:'move',cell:52},id(4),id(77))); assert.deepEqual(await f.state(),start);
  for(const [actor,from,to] of [[4,53,45],[5,12,28],[4,54,38],[5,3,39]]) {
    await f.click('move',id(actor),{cell:from});await f.click('move',id(actor),{cell:to});
  }
  const end=await f.state();assert.equal(end.stage,'finished');assert.equal(position(end.board).end,'b');
  await f.click('move',id(4),{cell:52});assert.deepEqual(await f.state(),end);
  f.restart();await f.interact(f.selected);assert.equal(f.posts.length,1);
});
test('chess queen with many destinations and promotion controls fit the embed byte limit',async()=>{
  const game=new ChessGame(new URL('file:///unused/'));
  const session={kind:'chess',id:id(7),community:id(1),channel:id(2),privatePost:id(8),publicPost:null,
    x:{id:id(4),name:'Ada'},o:{id:id(5),name:'Ben'},mode:'human',stage:'playing',version:0,selected:35,promoteTo:null,
    board:{moves:[],start:'7k/8/8/8/3Q4/8/8/K7 w - - 0 1'}};
  assert.ok(Buffer.byteLength(await game.render(session))<65536);
  session.board.start='7k/P7/8/8/8/8/8/7K w - - 0 1';session.selected=8;session.promoteTo=0;
  const html=await game.render(session);assert.ok(Buffer.byteLength(html)<65536);assert.match(html,/Promote to knight/);
});
test('promotion is chosen through the real callback and survives restart',async t=>{
  const f=await fixture(t,'chess',{step:'select',mode:'human'});await f.click('join',id(5));
  const s=await f.state();s.board={moves:[],start:'7k/P7/8/8/8/8/8/7K w - - 0 1'};
  await writeFile(new URL(`${id(1)}/${f.game}.json`,f.directory),JSON.stringify(s));
  await f.click('move',id(4),{cell:8});await f.click('move',id(4),{cell:0});
  assert.equal((await f.state()).promoteTo,0);assert.match(f.updates.at(-1),/Promote to knight/);
  f.restart();await f.click('promote',id(4),{promotion:'n'});
  assert.equal(engine((await f.state()).board).get('a8').type,'n');
  assert.equal((await f.state()).stage,'finished');
});
test('chess legal moves, castling, en passant, underpromotion, mate and draws',()=>{
  assert.equal(position(initialBoard()).moves.length,20);
  assert.equal(play(initialBoard(),{from:52,to:28}),null);
  let b={moves:[],start:'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'};
  b=play(b,{from:60,to:62}); assert.equal(engine(b).get('f1').type,'r');
  b={moves:['e4','a6','e5','d5']}; b=play(b,{from:28,to:19});
  assert.equal(engine(b).get('d5'),undefined); assert.equal(engine(b).get('d6').color,'w');
  b=play({moves:[],start:'7k/P7/8/8/8/8/8/7K w - - 0 1'},{from:8,to:0,promotion:'n'});
  assert.equal(engine(b).get('a8').type,'n');
  assert.equal(position({moves:['f3','e5','g4','Qh4#']}).end,'b');
  assert.equal(position({moves:[],start:'7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'}).end,'draw');
  assert.equal(position({moves:['Nf3','Nf6','Ng1','Ng8','Nf3','Nf6','Ng1','Ng8']}).end,'draw');
  const state=initialBoard(),copy=structuredClone(state);
  assert.ok(play(state,botMove(state))); assert.deepEqual(state,copy);
});
