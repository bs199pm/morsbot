import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture as gameFixture,id} from '../../../test/helpers/game-fixture.mjs';
import {botMove,result} from '../../../.build/modules/games/tic-tac-toe/rules.js';
import {embedTree} from '../../../test/helpers/embed-tree.mjs';
import {embedVisible} from '../../../node_modules/@pulchra/standard-library/src/generated/embed-runtime.mjs';
const fixture = t => gameFixture(t,'tic_tac_toe');

test('public lobby hides Join game from its creator and admits only another member', async t => {
  const f=await gameFixture(t,'tic_tac_toe',{step:'select',mode:'human'});
  const nodes=n=>[n,...n.children.flatMap(nodes)];
  const join=nodes(embedTree(f.posts[0].html)).find(n=>n.id==='join-game');
  const viewer=member_id=>({member_id,role_ids:[],permissions:'0'});
  assert.equal(embedVisible(join.visibility,viewer(id(4))),false,'creator must not see Join game');
  assert.equal(embedVisible(join.visibility,viewer(id(5))),true,'another member can join');
  assert.equal(embedVisible(join.visibility,null),false,'unknown viewer must not see Join game');
  const waiting=await f.state();
  await f.click('join',id(4));
  assert.deepEqual(await f.state(),waiting,'a forged self-join cannot alter the lobby');
  await f.click('join',id(5));
  assert.equal((await f.state()).o.id,id(5));
});

test('playing card supplies member portraits and native pending actions for immediate moves', async t => {
  const f=await gameFixture(t,'tic_tac_toe',{step:'select',mode:'bot'});
  const tree=embedTree(f.updates.at(-1));
  const nodes=n=>[n,...n.children.flatMap(nodes)];
  assert.deepEqual(nodes(tree).filter(n=>n.image).map(n=>n.image.asset),[
    {kind:'member_avatar',member_id:id(4)}, {kind:'member_avatar',member_id:id(3)},
  ]);
  assert.equal(tree.attributes['data-turn'],'X');
  for (const cell of nodes(tree).filter(n=>n.id?.startsWith('cell-'))) {
    assert.equal(cell.action?.id,'games.tic_tac_toe');
    assert.equal(cell.events,undefined,'Moves must use the immediate native pending lock');
  }
});

test('picker selection opens setup; Morsbot plays O privately and state survives restart/retry', async t => {
  const f=await fixture(t);
  assert.match(f.updates[0],/Choose your opponent/);
  assert.match(f.updates[0],/Play against Morsbot/);
  await f.click('bot');
  assert.equal(f.posts.length,0);
  assert.equal((await f.state()).stage,'playing');
  const move=await f.click('move',id(4),{cell:0});
  const played=await f.state();
  assert.equal(played.board[0],'X');
  assert.equal(played.board[4],'O');
  assert.match(f.updates.at(-1),/Ada&#39;s turn|Ada&apos;s turn/);
  f.restart(); await f.interact(move);
  assert.deepEqual(await f.state(),played,'retry must not play twice');
  await f.click('move',id(5),{cell:1});
  await f.click('move',id(4),{cell:0});
  await f.click('move',id(4),{cell:9});
  await f.click('move',id(4),{cell:'1'});
  assert.deepEqual(await f.state(),played,'spectators, occupied and invalid cells cannot play');
});

test('public lobby admits one other member, enforces turns/source/version and finishes a win', async t => {
  const f=await fixture(t);
  const invite=await f.click('human');
  assert.equal(f.posts.length,1);
  assert.notEqual(f.posts[0].options.operationId,invite.id);
  assert.match(f.posts[0].html,/Join game/);
  assert.match(f.updates.at(-1),/Lobby posted/);
  const waiting=await f.state();
  await f.click('join');
  assert.equal((await f.state()).o,null,'creator cannot join their own lobby');
  await Promise.all([id(5),id(6)].map(user => f.interact(f.context({game:f.game,version:waiting.version,step:'join'},user,id(9)))));
  assert.equal((await f.state()).o.id,id(5));
  const start=await f.state();
  await f.click('move',id(5),{cell:0});
  await f.click('move',id(6),{cell:0});
  await f.interact(f.context({game:f.game,version:start.version,step:'move',cell:0},id(4),id(77)));
  assert.deepEqual(await f.state(),start,'wrong turn, spectator and copied source cannot change the board');
  await f.click('move',id(4),{cell:0});
  const first=await f.state();
  await f.interact(f.context({game:f.game,version:start.version,step:'move',cell:1},id(4),id(9)));
  assert.deepEqual(await f.state(),first,'stale version cannot play another move');
  for (const [user,cell] of [[5,3],[4,1],[5,4],[4,2]]) await f.click('move',id(user),{cell});
  const won=await f.state();
  assert.equal(result(won.board),'X'); assert.equal(won.stage,'finished');
  assert.match(f.updates.at(-1),/Ada wins!/);
  assert.equal((f.updates.at(-1).match(/disabled="disabled"/g) ?? []).length,9);
  await f.click('move',id(5),{cell:8});
  assert.deepEqual(await f.state(),won);
  f.restart(); await f.interact(invite);
  assert.equal(f.posts.length,1,'old setup cannot publish another lobby');
});

test('a full board ends in a draw and disables every square', async t => {
  const f=await fixture(t); await f.click('human'); await f.click('join',id(5));
  for (const [index,cell] of [0,1,2,4,3,5,7,6,8].entries()) await f.click('move',id(index%2 ? 5 : 4),{cell});
  assert.equal(result((await f.state()).board),'draw');
  assert.match(f.updates.at(-1),/a draw/);
  assert.equal((f.updates.at(-1).match(/disabled="disabled"/g) ?? []).length,9);
});

test('a lost lobby receipt retries the same post after restart', async t => {
  const f=await fixture(t);
  const s=await f.state();
  const invite=f.context({game:f.game,version:s.version,step:'human'});
  const send=f.client.message.sendEmbed;
  f.client.message.sendEmbed=async (...args) => {await send(...args);throw new Error('Receipt lost');};
  await assert.rejects(f.interact(invite),/Receipt lost/);
  assert.equal(f.posts.length,1);
  assert.equal((await f.state()).stage,'setup');
  f.restart(); f.client.message.sendEmbed=send;
  await f.interact(invite);
  assert.equal(f.posts.length,1,'native exact replay must not create a duplicate lobby');
  assert.equal((await f.state()).stage,'lobby');
  assert.match(f.updates.at(-1),/Lobby posted/);
});

test('failed response delivery retries the persisted move exactly after restart', async t => {
  const f=await fixture(t); await f.click('bot');
  const s=await f.state(), c=f.context({game:f.game,version:s.version,step:'move',cell:0});
  let pending;
  c.update=async html => {pending=html;throw new Error('Connection lost');};
  await assert.rejects(f.interact(c),/Connection lost/);
  const committed=await f.state(); f.restart();
  c.update=async html => {assert.equal(html,pending); return {id:id(1)};};
  await f.interact(c);
  assert.deepEqual(await f.state(),committed);
});

test('Morsbot never loses against any legal sequence of player moves', () => {
  let endings=0;
  const play = board => {
    for (let cell=0;cell<9;cell++) {
      if (board[cell]) continue;
      const next=[...board]; next[cell]='X';
      assert.notEqual(result(next),'X');
      if (!result(next)) {const reply=botMove(next); assert.ok(Number.isInteger(reply)); assert.equal(next[reply],''); next[reply]='O';}
      if (result(next)) ++endings; else play(next);
    }
  };
  play(Array(9).fill('')); assert.ok(endings>100);
});
