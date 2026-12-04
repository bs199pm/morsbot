import test from 'node:test';
import assert from 'node:assert/strict';
import {GamesModule} from '../../../.build/modules/games.js';
import {fixture,id} from '../../../test/helpers/game-fixture.mjs';
import {embedTree} from '../../../test/helpers/embed-tree.mjs';
import {initialBoard,legalMoves,canPlaceWall,legalWalls,play,botMove,winner,distance} from '../../../.build/modules/games/quoridor/rules.js';
const nodes=tree=>[tree,...tree.children.flatMap(nodes)];

test('Quoridor picker opens a private bot game and accepts a move and a wall',async t=>{
  const module=new GamesModule(new URL('file:///unused/'));let picker;
  await module.games({replyPrivate:async response=>{picker=nodes(embedTree(response.embedHtml));}});
  const button=picker.find(n=>n.id==='quoridor-bot');assert.ok(button,'Quoridor must be in /games');
  const f=await fixture(t,'quoridor',button.arguments);
  assert.equal(f.posts.length,0);assert.equal((await f.state()).stage,'playing');
  const move=nodes(embedTree(f.updates.at(-1))).find(n=>n.tag==='button'&&n.arguments.step==='move');
  assert.ok(move);await f.interact(f.context(move.arguments));
  let s=await f.state();assert.equal(s.board.turn,0);assert.notEqual(s.board.pawns[0],76);
  await f.click('tool',id(4),{tool:'h'});
  const wall=nodes(embedTree(f.updates.at(-1))).find(n=>n.tag==='button'&&n.arguments.step==='wall');
  assert.ok(wall);await f.interact(f.context(wall.arguments));
  s=await f.state();assert.equal(s.board.remaining[0],9);assert.equal(s.board.turn,0);
  assert.ok(s.board.walls.length>=1);
  assert.equal(s.board.walls[0].owner,0);
});

test('Quoridor jumps straight and only sidesteps when a wall or edge prevents the jump',()=>{
  const board=initialBoard();board.pawns=[40,31];
  assert.deepEqual(new Set(legalMoves(board)),new Set([22,49,39,41]));
  board.walls=[{row:2,col:4,orientation:'h'}];
  assert.deepEqual(new Set(legalMoves(board)),new Set([30,32,49,39,41]));
  board.walls.push({row:3,col:3,orientation:'v'});
  assert.ok(!legalMoves(board).includes(30));assert.ok(legalMoves(board).includes(32));
  board.walls=[];board.pawns=[17,8];
  assert.deepEqual(new Set(legalMoves(board)),new Set([7,26,16]));
  board.pawns=[43,44];
  assert.deepEqual(new Set(legalMoves(board)),new Set([34,52,42,35,53]),'Right-edge jump does not wrap to the next row');
});

test('Quoridor walls block two edges, cannot overlap or cross, and must leave both goal routes',()=>{
  const board=initialBoard(),h={row:7,col:4,orientation:'h'};
  const next=play(board,{kind:'wall',wall:h});
  assert.ok(next);assert.deepEqual(board.remaining,[10,10]);assert.equal(board.walls.length,0);
  assert.equal(next.walls[0].owner,0);
  assert.ok(!legalMoves({...next,turn:0}).includes(67));
  assert.equal(canPlaceWall(next,h),false);
  assert.equal(canPlaceWall(next,{...h,col:3}),false);
  assert.equal(canPlaceWall(next,{...h,orientation:'v'}),false);
  assert.equal(canPlaceWall(next,{...h,col:6}),true,'Parallel walls can meet at their ends');
  assert.equal(canPlaceWall(next,{row:6,col:3,orientation:'v'}),true,'Perpendicular walls can form a T');
  for(const wall of [{...h,row:8},{...h,col:-1},{...h,row:0.5},{...h,orientation:'x'}])assert.equal(canPlaceWall(board,wall),false);
  const trapped=initialBoard();trapped.pawns=[72,4];
  const sealing={row:7,col:0,orientation:'v'};
  // A vertical wall would close the bottom-left corner without crossing this barrier.
  trapped.walls=[{row:6,col:0,orientation:'h'}];
  assert.ok(Number.isFinite(distance(trapped,0)));
  assert.equal(canPlaceWall(trapped,sealing),false,'Cannot seal the current player into the bottom-left corner');
  trapped.turn=1;assert.equal(canPlaceWall(trapped,sealing),false,'Cannot seal the opponent either');
  const exhausted=initialBoard();exhausted.remaining[0]=0;
  assert.deepEqual(legalWalls(exhausted),[]);assert.ok(legalMoves(exhausted).length);
});

test('Quoridor detects either goal edge and the bot wins or blocks an immediate threat',()=>{
  for(const side of [0,1]){
    const board=initialBoard();board.turn=side;board.pawns[side]=side===0?9:63;
    const move=botMove(board);assert.equal(move.kind,'move');
    const next=play(board,move);assert.equal(winner(next),side);assert.equal(botMove(next),null);
    assert.equal(play(next,{kind:'move',cell:40}),null);
  }
  const threat=initialBoard();threat.turn=1;threat.pawns=[13,40];
  const reply=botMove(threat);assert.equal(reply.kind,'wall');
  assert.equal(play(threat,reply).walls.at(-1).owner,1);
  assert.ok(!legalMoves(play(threat,reply)).some(cell=>cell<9));
});

test('Quoridor bot always returns a legal action through a complete match',()=>{
  let board=initialBoard(),turns=0;
  while(winner(board)===null&&turns<160){
    const move=botMove(board);assert.ok(move,`No action at turn ${turns}: ${JSON.stringify(board)}`);
    const next=play(board,move);assert.ok(next);board=next;turns++;
    assert.ok(Number.isFinite(distance(board,0))&&Number.isFinite(distance(board,1)));
  }
  assert.notEqual(winner(board),null,'Bot match must make progress to a winner');
});

test('Quoridor rejects foreign sources, spectators, stale actions and illegal walls, and survives delivery retries',async t=>{
  const f=await fixture(t,'quoridor',{step:'select',mode:'human'});
  await f.click('join',id(5));const start=await f.state();
  await f.click('move',id(5),{cell:67});assert.deepEqual(await f.state(),start);
  await f.click('tool',id(6),{tool:'h'});assert.deepEqual(await f.state(),start);
  await f.interact(f.context({game:f.game,version:start.version,step:'move',cell:67},id(4),id(99)));
  assert.deepEqual(await f.state(),start);
  await f.click('move',id(4),{cell:40});assert.deepEqual(await f.state(),start);
  await f.click('tool',id(4),{tool:'h'});const choosing=await f.state();
  assert.deepEqual(choosing.board,start.board,'Choosing a tool does not spend the turn');
  for(const cell of [-1,64,0.5,'0']){await f.click('wall',id(4),{cell});assert.deepEqual(await f.state(),choosing);}
  const request=f.context({game:f.game,version:choosing.version,step:'wall',cell:0},id(4),id(9));
  request.update=async()=>{throw new Error('Disconnected');};await assert.rejects(f.interact(request),/Disconnected/);
  const saved=await f.state();assert.equal(saved.board.remaining[0],9);
  assert.equal(saved.board.walls[0].owner,0);
  f.restart();request.update=async()=>{};await f.interact(request);assert.deepEqual(await f.state(),saved);
  await f.interact(f.context({...request.options,cell:2},id(5),id(9)));assert.deepEqual(await f.state(),saved);
  await f.click('tool',id(5),{tool:'v'});const selected=await f.state();
  await f.click('wall',id(5),{cell:0});assert.deepEqual(await f.state(),selected,'Cannot cross an existing wall');
});

test('Quoridor public callbacks reach a winner and remove playable controls',async t=>{
  const f=await fixture(t,'quoridor',{step:'select',mode:'human'});await f.click('join',id(5));
  for(let i=0;i<24&&(await f.state()).stage==='playing';i++){
    const s=await f.state(),side=s.board.turn;
    const move=botMove({...s.board,remaining:[0,0]});await f.click('move',side===0?id(4):id(5),{cell:move.cell});
  }
  const done=await f.state();assert.equal(done.stage,'finished');assert.match(f.updates.at(-1),/wins!/);
  assert.equal(nodes(embedTree(f.updates.at(-1))).filter(n=>n.tag==='button').length,0);
  await f.click('move',id(4),{cell:0});assert.deepEqual(await f.state(),done);
});

test('Quoridor 2p joins a public lobby and alternates moves and walls',async t=>{
  const f=await fixture(t,'quoridor',{step:'select',mode:'human'});
  assert.equal(f.posts.length,1);assert.equal((await f.state()).stage,'lobby');
  await f.click('join',id(5));assert.equal((await f.state()).stage,'playing');
  await f.click('move',id(4),{cell:67});assert.equal((await f.state()).board.turn,1);
  await f.click('tool',id(5),{tool:'v'});
  await f.click('wall',id(5),{cell:0});
  const s=await f.state();assert.equal(s.board.turn,0);assert.deepEqual(s.board.remaining,[10,9]);
  assert.deepEqual(s.board.walls,[{row:0,col:0,orientation:'v',owner:1}]);
});
