import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,id} from '../../../test/helpers/game-fixture.mjs';
import {embedTree} from '../../../test/helpers/embed-tree.mjs';
import {writeFile,readFile} from 'node:fs/promises';
import {initialBoard,placeShip,fire,botShot,randomFleet,shipLengths} from '../../../.build/modules/games/battleship/rules.js';
const nodes=t=>[t,...t.children.flatMap(nodes)];

test('fleet panel selects any ship, repositions it, rotates its preview and removes just that ship',async t=>{
  const f=await fixture(t,'battleship',{step:'select',mode:'bot'});
  const choices=nodes(embedTree(f.updates.at(-1))).filter(n=>n.arguments.step==='ship');
  assert.equal(choices.length,5,'All five ships must be selectable before placement');
  await f.click('ship',id(4),{ship:4,phase:'setup'});
  await f.click('move',id(4),{cell:88,phase:'setup'});
  assert.deepEqual((await f.state()).board.fleets.w[4],[88,89]);
  await f.click('ship',id(4),{ship:4,phase:'setup'});
  await f.click('rotate',id(4),{phase:'setup'});
  const before=await f.state();
  await f.click('move',id(4),{cell:98,phase:'setup'});
  assert.deepEqual((await f.state()).board.fleets.w,before.board.fleets.w,'Invalid move preserves the original ship');
  await f.click('move',id(4),{cell:78,phase:'setup'});
  assert.deepEqual((await f.state()).board.fleets.w[4],[78,88]);
  await f.click('ship',id(4),{ship:0,phase:'setup'});
  await f.click('move',id(4),{cell:0,phase:'setup'});
  await f.click('ship',id(4),{ship:4,phase:'setup'});
  await f.click('remove',id(4),{phase:'setup'});
  const after=await f.state();assert.deepEqual(after.board.fleets.w[4],[]);assert.equal(after.board.fleets.w[0].length,5);
  await f.click('ready',id(4),{phase:'setup'});assert.equal((await f.state()).stage,'setup');
});

test('manual Battleship placement rejects overlaps and edges; shots sink ships and finish the game',()=>{
  let fleet=[];
  assert.equal(placeShip(fleet,8,false),null);
  assert.equal(placeShip(fleet,70,true),null);
  fleet=placeShip(fleet,0,false);
  assert.equal(placeShip(fleet,2,true),null);
  for(const cell of [10,20,30,40])fleet=placeShip(fleet,cell,false);
  assert.deepEqual(fleet.map(s=>s.length),shipLengths);
  const board=initialBoard();board.fleets.w=randomFleet();board.fleets.b=fleet;
  for(const cell of fleet.flat()){
    board.turn='w';const next=fire(board,cell);assert.ok(next);Object.assign(board,next);
  }
  assert.equal(board.winner,'w');assert.equal(board.last.at(-1).result,'sunk');
  assert.equal(fire(board,99),null);
  const fresh=initialBoard();fresh.fleets.w=randomFleet();fresh.fleets.b=randomFleet();
  const next=fire(fresh,0);assert.equal(fresh.shots.w.length,0);assert.equal(next.turn,'b');
  next.turn='w';assert.equal(fire(next,0),null);
  for(let i=0;i<50;i++){
    const f=randomFleet();assert.equal(new Set(f.flat()).size,17);
    assert.deepEqual(f.map(s=>s.length),shipLengths);
  }
});

test('Battleship bot chooses from shot information without seeing unhit ships',()=>{
  const shots=[{cell:44,result:'hit'},{cell:43,result:'miss'}];
  assert.ok([34,45,54].includes(botShot(shots)));
  assert.equal(botShot(Array.from({length:99},(_,cell)=>({cell,result:'miss'}))),99);
});

test('Battleship starts with manual placement and plays against the bot through production callbacks',async t=>{
  const f=await fixture(t,'battleship',{step:'select',mode:'bot'});
  assert.equal((await f.state()).stage,'setup');
  await f.click('ready');assert.equal((await f.state()).stage,'setup');
  for(const cell of [0,10,20,30,40])await f.click('move',id(4),{cell,phase:'setup'});
  const before=await f.state();assert.equal(before.board.fleets.w.length,5);
  await f.click('ready');assert.equal((await f.state()).stage,'playing');
  const shot=await f.click('move',id(4),{cell:0,phase:'battle'});
  const after=await f.state();assert.equal(after.board.shots.w.length,1);assert.equal(after.board.shots.b.length,1);
  f.restart();await f.interact(shot);assert.deepEqual(await f.state(),after);
  const board=nodes(embedTree(f.updates.at(-1)));
  const caption=board.find(n=>n.attributes?.class==='replay-caption');
  assert.ok(nodes(caption).some(n=>n.tag==='member-name'&&n.attributes['data-member-id']===id(3)), 'Replay identifies the bot by member ID');
  const hint=board.find(n=>n.attributes?.class==='hint');
  assert.deepEqual(nodes(hint).filter(n=>n.tag==='member-name').map(n=>n.attributes['data-member-id']),[id(4),id(3)], 'Shot history renders both authors');
  assert.equal(board.filter(n=>n.id?.startsWith('shot-')).length,100);
  assert.ok(!f.updates.at(-1).includes('data-state="ship"'),'Opponent ships never reach the target markup');
});

test('two players place fleets on receipt-bound private cards; public markup contains no hidden fleet information',async t=>{
  const f=await fixture(t,'battleship',{step:'select',mode:'human'});
  assert.ok(!f.posts[0].html.includes('shot-'));
  const invitation=nodes(embedTree(f.posts[0].html)).find(n=>n.id==='join-game');
  assert.equal(invitation.command,'games');
  assert.deepEqual(invitation.arguments, {}, 'The invitation uses its source card, not slash arguments');
  let reply;
  const command={id:id(70),userId:id(5),channelId:id(2),client:f.client,options:invitation.arguments,source:{post_id:id(9),button:0},
    replyPrivate:async content=>{reply=content;return {id:id(71)};}};
  await f.openPrivate(command);assert.equal((await f.state()).o.name,'Ben');
  assert.ok(Buffer.byteLength(JSON.stringify(reply))<30000);
  const privateClick=async(side,step,extra={})=>{
    const s=await f.state();const c=f.context({game:f.game,version:s.prep[side].rev,phase:'setup',step,...extra},side==='w'?id(4):id(5),side==='w'?id(8):id(71));
    await f.interact(c);return c;
  };
  await privateClick('b','open');
  const opening=await f.state();
  await f.interact(f.context({game:f.game,step:'open'},id(4),id(71)));
  assert.deepEqual(await f.state(),opening,'Creator cannot open the opponent private source');
  await privateClick('w','rotate');
  await privateClick('w','move',{cell:0});
  assert.deepEqual((await f.state()).board.fleets.w,[[0,10,20,30,40]]);
  await privateClick('w','ship',{ship:0});await privateClick('w','remove');await privateClick('w','rotate');
  // Separate setup revisions allow both players to use their current cards.
  let last;
  for(const cell of [0,10,20,30,40]){
    await privateClick('w','move',{cell});last=await privateClick('b','move',{cell:cell+5});
  }
  const placed=await f.state();f.restart();await f.interact(last);assert.deepEqual(await f.state(),placed);
  await f.openPrivate(command);assert.equal(reply.embedHtml,placed.entries[id(70)].html);
  await privateClick('w','ready');await privateClick('b','ready');
  assert.equal((await f.state()).stage,'playing');
  await f.click('refresh');
  const publicBefore=f.updates.at(-1);
  assert.ok(!publicBefore.includes('data-state="ship"'));
  // An entirely different unseen fleet must produce byte-identical public markup.
  const saved=await f.state();saved.board.fleets.b=randomFleet();
  await writeFile(new URL(`${id(1)}/${f.game}.json`,f.directory),JSON.stringify(saved));
  await f.click('refresh');assert.equal(f.updates.at(-1),publicBefore);
  const start=await f.state();
  await f.click('move',id(5),{phase:'battle',cell:0});assert.deepEqual(await f.state(),start);
  await f.click('move',id(6),{phase:'battle',cell:0});assert.deepEqual(await f.state(),start);
  const c=f.context({game:f.game,step:'move',phase:'battle',version:start.version,cell:0},id(4),id(9));
  c.update=async()=>{throw new Error('Disconnected');};await assert.rejects(f.interact(c),/Disconnected/);
  const committed=await f.state();assert.equal(committed.board.turn,'b');
  f.restart();c.update=async()=>{};await f.interact(c);assert.deepEqual(await f.state(),committed);
  await f.click('move',id(5),{phase:'battle',cell:0});assert.equal((await f.state()).board.turn,'w');
  const after=await f.state();await f.click('move',id(4),{phase:'battle',cell:0});assert.deepEqual(await f.state(),after);
  await f.click('refresh',id(6));assert.ok(!f.updates.at(-1).includes('data-state="ship"'));
});

test('private boards resolve the clicked card among multiple matches and reject unrelated sources',async t=>{
  const f=await fixture(t,'battleship',{step:'select',mode:'human'});
  f.client.message.sendEmbed=async()=>({id:id(90)});
  const second=f.context({step:'select',mode:'human'});
  await f.interact(second);
  let reply;
  const command={id:id(70),userId:id(5),channelId:id(2),client:f.client,options:{},source:{post_id:id(90),button:0},
    replyPrivate:async content=>{reply=content;return {id:id(71)};}};
  f.restart();await f.openPrivate(command);
  assert.ok(reply.embedHtml.includes('Open private board'));
  assert.equal((await f.state()).o,null,'The other lobby must stay open');
  const state=JSON.parse(await readFile(new URL(`${id(1)}/${second.id}.json`,f.directory),'utf8'));
  assert.equal(state.o.id,id(5));
  for(const change of [{source:{post_id:id(91),button:0}}, {channelId:id(92)}, {source:{post_id:id(8),button:0}}]){
    await f.openPrivate({...command,id:id(72),...change});
    assert.equal(reply,'Game unavailable. Open /games to start again.');
  }
  await f.openPrivate({...command,id:id(73),userId:id(6)});
  assert.equal(reply,'This match already has two players.');
});

test('public Battleship reaches a winner through callbacks and disables further shots',async t=>{
  const f=await fixture(t,'battleship',{step:'select',mode:'human'});
  const s=await f.state();s.o={id:id(5),name:'Ben'};s.stage='playing';s.prep.w.ready=true;s.prep.b.ready=true;
  s.board.fleets.w=randomFleet();s.board.fleets.b=randomFleet();
  s.board.shots.w=s.board.fleets.b.flat().slice(0,-1);
  const target=s.board.fleets.b.flat().at(-1);
  await writeFile(new URL(`${id(1)}/${f.game}.json`,f.directory),JSON.stringify(s));
  await f.click('move',id(4),{cell:target,phase:'battle'});
  assert.equal((await f.state()).board.winner,'w');assert.equal((await f.state()).stage,'finished');
  const hint=nodes(embedTree(f.updates.at(-1))).find(n=>n.attributes?.class==='hint');
  assert.deepEqual(nodes(hint).filter(n=>n.tag==='member-name').map(n=>n.attributes['data-member-id']),[id(4)], 'The winning player uses native name rendering');
  const buttons=nodes(embedTree(f.updates.at(-1))).filter(n=>n.id?.startsWith('shot-'));
  assert.equal(buttons.length,100);assert.ok(buttons.every(n=>n.attributes.disabled));
  const ended=await f.state();await f.click('move',id(5),{cell:99,phase:'battle'});assert.deepEqual(await f.state(),ended);
});
