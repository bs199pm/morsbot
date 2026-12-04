import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,id} from '../../../test/helpers/game-fixture.mjs';
import {initialBoard,position,play,botMove} from '../../../.build/modules/games/filler/rules.js';
import {writeFile} from 'node:fs/promises';

test('Filler starts from 1p and accepts a color with a Morsbot reply',async t=>{
  const f=await fixture(t,'filler',{step:'select',mode:'bot'});
  const start=await f.state();
  assert.equal(start.stage,'playing');assert.equal(start.o.name,'Morsbot');
  const color=[0,1,2,3,4,5].find(c=>!start.board.colors.includes(c));
  const click=await f.click('move',id(4),{color});
  const next=await f.state();assert.equal(next.version,1);assert.equal(next.board.turn,0);
  assert.equal(next.board.colors[0],color);assert.equal(f.posts.length,0);
  f.restart();await f.interact(click);assert.deepEqual(await f.state(),next);
});

test('Filler captures connected tiles, never diagonals or enemy territory, and rejects both occupied colors',()=>{
  const b={cells:Array(56).fill(5),owners:Array(56).fill(null),colors:[0,1],turn:0};
  b.owners[48]=0;b.cells[48]=0;b.owners[7]=1;b.cells[7]=1;
  for(const i of [40,32,33,25,17,9,1,2,3,4,5,6,49])b.cells[i]=2;
  b.cells[42]=2;
  const copy=structuredClone(b),n=play(b,2);
  assert.deepEqual(b,copy);assert.equal(n.owners[6],0);assert.equal(n.owners[7],1);assert.equal(n.owners[42],null);
  assert.equal(n.cells[48],2);assert.equal(n.turn,1);assert.equal(position(n).scores[0],14);
  for(const color of [0,1,-1,6,1.5,NaN,'2'])assert.equal(play(b,color),null);
  const noCapture=play(b,3);assert.deepEqual(noCapture.owners,b.owners);assert.equal(noCapture.turn,1);
  // Do not wrap right-edge tiles onto the next row.
  const edge={cells:Array(56).fill(5),owners:Array(56).fill(null),colors:[0,1],turn:0};
  edge.owners[7]=0;edge.cells[7]=0;edge.owners[48]=1;edge.cells[48]=1;edge.cells[8]=2;
  assert.equal(play(edge,2).owners[8],null);
});

test('Filler board generation, bot legality and completed scores across 50 seeded matches',()=>{
  for(let seed=1;seed<=50;seed++){
    let value=seed;const random=()=>((value=(Math.imul(1664525,value)+1013904223)>>>0)/4294967296);
    let b=initialBoard(random),turns=0;
    assert.equal(b.cells.length,56);assert.notEqual(...b.colors);assert.deepEqual(position(b).scores,[1,1]);
    while(position(b).end===null&&turns++<100){
      const before=structuredClone(b),color=botMove(b);assert.ok(position(b).moves.includes(color));
      assert.deepEqual(b,before);b=play(b,color);
      assert.ok(b.owners.every((owner,i)=>owner===null||b.cells[i]===b.colors[owner]));
    }
    assert.ok(turns<100);assert.equal(position(b).scores.reduce((a,v)=>a+v),56);assert.equal(botMove(b),null);
  }
  const draw={cells:Array(56).fill(0),owners:Array.from({length:56},(_,i)=>i<28?0:1),colors:[0,1],turn:0};
  assert.equal(position(draw).end,'draw');assert.equal(play(draw,2),null);
});

test('Filler rejects out-of-turn, invalid, wrong-source and stale moves; failed delivery can retry after restart',async t=>{
  const f=await fixture(t,'filler',{step:'select',mode:'human'});
  const lobby=await f.state();await f.click('join',id(4));await f.click('join',id(3));assert.deepEqual(await f.state(),lobby);
  await f.click('join',id(5));const start=await f.state(),color=position(start.board).moves[0];
  await f.click('move',id(5),{color});await f.click('move',id(6),{color});
  for(const color of [...start.board.colors,-1,6,'2'])await f.click('move',id(4),{color});
  await f.interact(f.context({game:f.game,version:start.version,step:'move',color},id(4),id(20)));
  assert.deepEqual(await f.state(),start);
  const c=f.context({game:f.game,version:start.version,step:'move',color},id(4),id(9));
  c.update=async()=>{throw new Error('Disconnected');};await assert.rejects(f.interact(c),/Disconnected/);
  const committed=await f.state();assert.deepEqual(committed.board,play(start.board,color));
  f.restart();c.update=async()=>{};await f.interact(c);assert.deepEqual(await f.state(),committed);
  await f.interact(f.context({game:f.game,version:start.version,step:'move',color:position(committed.board).moves[0]},id(5),id(9)));
  assert.deepEqual(await f.state(),committed);
});

for(const mode of ['bot','human'])test(`Filler ${mode} plays a complete match through production callbacks`,async t=>{
  const f=await fixture(t,'filler',{step:'select',mode});if(mode==='human')await f.click('join',id(5));
  let s=await f.state(),turns=0;
  while(s.stage==='playing'&&turns++<100){
    await f.click('move',s.board.turn?id(5):id(4),{color:botMove(s.board)});s=await f.state();
    assert.ok(Buffer.byteLength(f.updates.at(-1))<30000,'Board stays small enough for private delivery');
  }
  assert.equal(s.stage,'finished');assert.notEqual(position(s.board).end,null);assert.match(f.updates.at(-1),/wins!|Draw/);
});

test('Filler renders a nearly full board and commits a drawn final move',async t=>{
  const f=await fixture(t,'filler',{step:'select',mode:'human'});await f.click('join',id(5));
  const s=await f.state();s.board={cells:Array.from({length:56},(_,i)=>i<28?1:0),owners:Array.from({length:56},(_,i)=>i<28?1:0),colors:[0,1],turn:0};
  s.board.owners[55]=null;s.board.cells[55]=2;
  await writeFile(new URL(`${id(1)}/${f.game}.json`,f.directory),JSON.stringify(s));
  await f.click('move',id(4),{color:0}); // Invalid color returns the current late-game board.
  await f.click('move',id(4),{color:2});assert.equal((await f.state()).stage,'finished');assert.match(f.updates.at(-1),/Draw/);
});

test('Filler 2p posts a lobby and alternates between two members',async t=>{
  const f=await fixture(t,'filler',{step:'select',mode:'human'});
  assert.equal(f.posts.length,1);await f.click('join',id(5));
  for(const side of [0,1]){
    const s=await f.state(),color=[0,1,2,3,4,5].find(c=>!s.board.colors.includes(c));
    await f.click('move',side?id(5):id(4),{color});
    assert.equal((await f.state()).board.turn,1-side);
  }
});
