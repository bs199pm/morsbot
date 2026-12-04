import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,id} from './helpers/game-fixture.mjs';
import {embedTree} from './helpers/embed-tree.mjs';
import {pieceReplay} from '../.build/modules/games/strategy-replay.js';
import {replayPresentation} from '../.build/modules/games/replay.js';
import {validateBotEmbed} from '../node_modules/@pulchra/standard-library/src/generated/embed-runtime.mjs';

test('a Morsbot reply carries a replay rather than revealing its mark immediately',async t=>{
  const f=await fixture(t,'tic_tac_toe',{step:'select',mode:'bot'});
  assert.ok(!embedTree(f.updates.at(-1)).attributes['data-replay']);
  await f.click('move',id(4),{cell:0});
  const tree=embedTree(f.updates.at(-1));
  assert.ok(tree.attributes['data-replay'],'The receiving view must know to replay and lock input');
  assert.ok(Object.keys(tree.presentation.keyframes).some(name=>name.startsWith('replay')));
});

for(const [kind,args,select] of [
  ['connect_four',{column:3}],['dots_and_boxes',{edge:0}],['chess',{cell:36},{cell:52}],['checkers',{cell:33},{cell:40}],
])for(const mode of ['bot','human'])test(`${kind} ${mode}: only a played move triggers replay, including delivery retries`,async t=>{
  const f=await fixture(t,kind,{step:'select',mode});if(mode==='human')await f.click('join',id(5));
  if(select)await f.click('move',id(4),select);
  assert.ok(!embedTree(f.updates.at(-1)).attributes['data-replay']);
  const c=await f.click('move',id(4),args),html=f.updates.at(-1),tree=embedTree(html);
  assert.ok(tree.attributes['data-replay']);assert.ok(Object.keys(tree.presentation.keyframes).length);
  f.restart();await f.interact(c);assert.equal(f.updates.at(-1),html);
});

test('castling animates king and rook; a capture chain follows each jump and fades captured pieces',()=>{
  const before=Array(64).fill(''),after=Array(64).fill('');before[60]='K';before[63]='R';after[62]='K';after[61]='R';
  const castle=pieceReplay([{from:60,to:62,before,after}],{K:'K',R:'R'});
  assert.deepEqual(castle.map(a=>a.selector),['#square-62::after','#square-61::after']);
  const first=Array(64).fill('');first[42]='k';first[33]='M';first[17]='M';
  const second=[...first];second[42]='';second[33]='';second[24]='k';
  const third=[...second];third[24]='';third[17]='';third[10]='k';
  const chain=pieceReplay([{from:42,to:24,before:first,after:second},{from:24,to:10,before:second,after:third}],{k:'K',M:'M'});
  assert.equal(chain.find(a=>a.selector==='#square-10::after').frames.length,3);
  assert.deepEqual(chain.filter(a=>a.selector.endsWith('::before')).map(a=>a.delay),[400,1050]);
  const long=pieceReplay([{from:0,to:63,before:Array(64).fill(''),after:Array(64).fill('')}],{});
  for(const replay of [castle,chain,long])validateBotEmbed({tag:'div',text:'',styles:{},command:null,arguments:{},children:[],presentation:replayPresentation({rules:[],keyframes:{}},1,replay)});
});
