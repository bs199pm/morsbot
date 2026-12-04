import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,id} from '../../../test/helpers/game-fixture.mjs';
import {initialBoard,countSolutions,conflicts,enter,complete} from '../../../.build/modules/games/sudoku/rules.js';
import {writeFile} from 'node:fs/promises';

test('Sudoku generates uniquely solvable puzzles and protects clues',()=>{
  for(let i=0;i<5;i++){
    const b=initialBoard();assert.equal(b.cells.length,81);assert.equal(countSolutions(b.given),1);
    assert.ok(b.given.filter(Boolean).length>=40);assert.ok(b.given.includes(0));assert.deepEqual(conflicts(b.cells),[]);
    const clue=b.given.findIndex(Boolean);assert.equal(enter(b,clue,0),null);assert.equal(complete(b),false);
    const blank=b.given.indexOf(0);const next=enter(b,blank,1);assert.equal(next.cells[blank],1);assert.equal(b.cells[blank],0);
  }
});
test('Sudoku detects conflicts, completes a puzzle, restarts, and rejects other sources and multiplayer',async t=>{
  const f=await fixture(t,'sudoku',{step:'select',mode:'solo'});
  const s=await f.state(),solved=Array.from({length:81},(_,i)=>(Math.floor(i/9)*3+Math.floor(i/27)+i%9)%9+1);
  s.board={given:[...solved],cells:[...solved]};s.board.given[80]=0;s.board.cells[80]=0;s.selected=80;
  await writeFile(new URL(`${id(1)}/${f.game}.json`,f.directory),JSON.stringify(s));
  await f.interact(f.context({game:f.game,version:s.version,step:'number',value:solved[80]},id(4),id(9)));
  assert.deepEqual(await f.state(),s);
  await f.click('number',id(4),{value:solved[79]});assert.ok(conflicts((await f.state()).board.cells).includes(80));
  const current=await f.state(),c=f.context({game:f.game,version:current.version,step:'number',value:solved[80]});
  c.update=async()=>{throw new Error('Disconnected');};await assert.rejects(f.interact(c),/Disconnected/);
  const done=await f.state();assert.equal(done.stage,'finished');assert.equal(complete(done.board),true);
  f.restart();c.update=async()=>{};await f.interact(c);assert.deepEqual(await f.state(),done);
  await f.click('new');assert.equal((await f.state()).stage,'playing');assert.equal((await f.state()).selected,-1);
  const rejected=await fixture(t,'sudoku',{step:'select',mode:'human'});await assert.rejects(rejected.state(),{code:'ENOENT'});assert.equal(rejected.posts.length,0);
});
test('Sudoku starts privately, accepts entries and erase, and deduplicates retries',async t=>{
  const f=await fixture(t,'sudoku',{step:'select',mode:'solo'});let s=await f.state();
  assert.equal(f.posts.length,0);const blank=s.board.given.indexOf(0);
  await f.click('move',id(4),{cell:blank});assert.equal((await f.state()).selected,blank);
  const entry=await f.click('number',id(4),{value:2});s=await f.state();assert.equal(s.board.cells[blank],2);
  f.restart();await f.interact(entry);assert.deepEqual(await f.state(),s);
  await f.click('number',id(5),{value:3});assert.deepEqual(await f.state(),s);
  await f.click('number',id(4),{value:0});assert.equal((await f.state()).board.cells[blank],0);
});
