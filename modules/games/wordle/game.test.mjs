import test from 'node:test';
import assert from 'node:assert/strict';
import {GamesModule} from '../../../.build/modules/games.js';
import {fixture,id} from '../../../test/helpers/game-fixture.mjs';
import {embedTree} from '../../../test/helpers/embed-tree.mjs';
import {writeFile} from 'node:fs/promises';
import {answers} from '../../../.build/modules/games/wordle/answers.js';
import {validGuesses} from '../../../.build/modules/games/wordle/guesses.js';
import {chooseAnswer,scoreGuess,letterMarks} from '../../../.build/modules/games/wordle/rules.js';

const nodes=tree=>[tree,...tree.children.flatMap(nodes)];
for(const length of [4,5,6]) test(`Wordle: picker ${length} starts a private round, accepts a guess, and replays`,async t=>{
  const module=new GamesModule(new URL('file:///unused/'));
  let picker;
  await module.games({replyPrivate:async response=>{picker=nodes(embedTree(response.embedHtml));}});
  const buttons=picker.filter(node=>node.action?.id==='games.wordle');
  assert.deepEqual(buttons.map(node=>node.children.map(child=>child.text).join('')),['4','5','6']);
  const button=buttons.find(node=>node.arguments.length===length);
  assert.ok(button,'Wordle length button must exist');
  const f=await fixture(t,'wordle',button.arguments);
  const start=await f.state();
  assert.equal(start.length,length);
  assert.equal(start.answer.length,length);
  assert.equal(start.stage,'playing');
  assert.equal(f.posts.length,0);
  assert.ok(!f.updates.at(-1).includes(start.answer.toUpperCase()),'Answer stays off the unfinished board');
  const board=nodes(embedTree(f.updates.at(-1)));
  const submit=board.find(node=>node.id==='guess-submit');
  assert.equal(board.find(node=>node.field?.name==='guess').field.max_length,length);
  await f.interact(f.context({...submit.arguments,guess:start.answer.toUpperCase()}));
  assert.equal((await f.state()).stage,'won');
  assert.match(f.updates.at(-1),/Solved in 1\/6/);
  await f.click('new');
  const next=await f.state();
  assert.equal(next.stage,'playing');
  assert.equal(next.length,length);
  assert.deepEqual(next.guesses,[]);
  assert.notEqual(next.answer,start.answer,'Replay chooses a fresh answer');
});

test('Wordle dictionaries contain distinct common answer subsets for every length',()=>{
  for(const length of [4,5,6]){
    const pool=answers[length],guesses=[...validGuesses].filter(word=>word.length===length);
    assert.ok(pool.length>=500);
    assert.equal(new Set(pool).size,pool.length);
    assert.ok(guesses.length>pool.length*3);
    assert.ok(pool.every(word=>word.length===length&&/^[a-z]+$/.test(word)&&validGuesses.has(word)));
    const selected=new Set(Array.from({length:40},()=>chooseAnswer(length)));
    assert.ok(selected.size>1,'Rounds are not tied to the date');
    assert.ok([...selected].every(word=>pool.includes(word)));
  }
});

test('Wordle scores repeated letters without reusing answer letters and retains strongest clues',()=>{
  assert.deepEqual(scoreGuess('apple','allee'),['correct','present','absent','absent','correct']);
  assert.deepEqual(scoreGuess('abbey','bobby'),['present','absent','correct','absent','correct']);
  assert.deepEqual(scoreGuess('level','eerie'),['present','correct','absent','absent','absent']);
  assert.deepEqual(scoreGuess('apple','apple'),Array(5).fill('correct'));
  assert.equal(letterMarks('apple',['allee','lemon']).a,'correct');
  assert.equal(letterMarks('apple',['allee']).e,'correct');
});

test('Wordle rejects invalid guesses without spending turns and accepts dictionary-only guesses',async t=>{
  const f=await fixture(t,'wordle',{step:'select',mode:'solo',length:5});
  const start=await f.state();
  for(const guess of [undefined,42,'','four','longer','ab1de','zzzzz','éclat']){
    await f.click('move',id(4),{guess});assert.deepEqual(await f.state(),start);
    assert.match(f.updates.at(-1),/Enter a 5-letter word|Not in the word list/);
  }
  const guess=[...validGuesses].find(word=>word.length===5&&!answers[5].includes(word));
  await f.click('move',id(4),{guess});assert.deepEqual((await f.state()).guesses,[guess]);
  assert.notEqual(nodes(embedTree(f.updates.at(-1))).find(n=>n.field?.name==='guess').id,'guess-0-0','Accepted guesses clear the input');
});

test('Wordle reveals the answer after six misses, disables guesses, and allows a sixth-try win',async t=>{
  for(const win of [false,true]){
    const f=await fixture(t,'wordle',{step:'select',mode:'solo',length:5});
    const s=await f.state();s.answer='apple';
    await writeFile(new URL(`${id(1)}/${f.game}.json`,f.directory),JSON.stringify(s));
    for(let i=0;i<6;i++)await f.click('move',id(4),{guess:win&&i===5?'apple':'crane'});
    const done=await f.state();assert.equal(done.stage,win?'won':'lost');
    assert.match(f.updates.at(-1),win?/Solved in 6\/6/:/The word was APPLE/);
    assert.ok(!nodes(embedTree(f.updates.at(-1))).some(n=>n.field||n.id==='guess-submit'));
    await f.click('move',id(4),{guess:'apple'});assert.deepEqual(await f.state(),done);
  }
});

test('Wordle persists retries and rejects stale, concurrent, foreign-player and foreign-source moves',async t=>{
  const f=await fixture(t,'wordle',{step:'select',mode:'solo',length:6});
  const start=await f.state();
  for(const change of [{userId:id(5)},{channelId:id(99)},{source:{post_id:id(99)}}]){
    await f.interact({...f.context({game:f.game,version:0,step:'move',guess:start.answer}),...change});
    assert.deepEqual(await f.state(),start);
  }
  const args={game:f.game,version:0,step:'move',guess:'banana'};
  const [first,second]=[f.context(args),f.context(args)];
  await Promise.all([f.interact(first),f.interact(second)]);
  const saved=await f.state();assert.equal(saved.guesses.length,1);
  f.restart();await f.interact(first);assert.deepEqual(await f.state(),saved);
  await f.click('new');const fresh=await f.state();
  const request=f.context({game:f.game,version:fresh.version,step:'move',guess:fresh.answer});
  request.update=async()=>{throw new Error('Disconnected');};
  await assert.rejects(f.interact(request),/Disconnected/);
  const committed=await f.state();assert.equal(committed.stage,'won');
  f.restart();request.update=async()=>{};await f.interact(request);assert.deepEqual(await f.state(),committed);
});

test('Wordle rejects unsupported lengths and multiplayer selection',async t=>{
  for(const selection of [{length:3},{length:7},{length:'5'},{length:undefined},{length:5,mode:'human'}]){
    const f=await fixture(t,'wordle',{step:'select',mode:'solo',...selection});
    await assert.rejects(f.state(),{code:'ENOENT'});assert.equal(f.updates.length,0);assert.equal(f.posts.length,0);
  }
});
