import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {commandDefinitions, createCommandsHandler} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {slashCommands} from '@pulchra/standard-library/commands';
import {embedTree} from './helpers/embed-tree.mjs';
import {embedNodes, runLocalEmbedScript} from './helpers/local-embed-script.mjs';
import {embedVisible} from '../node_modules/@pulchra/standard-library/src/generated/embed-runtime.mjs';
import bot from '../bot.mjs';

const id = n => n.toString(16).padStart(64, '0');
const config = overrides => ({step:'start', question:'What should we drink?', items:JSON.stringify(['Tea','Coffee']),
  duration:1, unit:'minutes', live:false, allow_changes:false, ...overrides});
const visibleText = html => {
  const read = node => [node.text, node.attributes?.['aria-description'] ?? '', ...node.children.map(read)].join(' ');
  return read(embedTree(html));
};
test('/poll is registered on the production bot', () => {
  assert.ok(commandDefinitions(bot.commands).some(command => command.name === 'poll'));
  assert.equal(typeof bot.interactions['poll.setup'], 'function');
  assert.equal(typeof bot.interactions['poll.vote'], 'function');
});

async function fixture(t) {
  const {PollsModule} = await import('../.build/modules/polls.js');
  const directory = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'morsbot-polls-')) + path.sep);
  const stop = new AbortController();
  t.after(async () => {stop.abort(); await rm(directory, {recursive:true, force:true});});
  let module = new PollsModule(directory), sequence = 100, reply;
  const posts = [], updates = [], dismissals = [], operations = new Map();
  const client = {communityId:id(1),
    channelId:id(2),
    authorId:id(3),
    permission: {
      can:async () => true
    },
    message: {
      dismissPrivateReply:async (responseId, options) => {
        assert.ok(posts.length, 'The public poll must be posted before dismissing its setup');
        dismissals.push({responseId,options}); return {id:id(600)};
      },
      sendEmbed:async (html, options) => {
        embedTree(html);
        const old = operations.get(options.operationId);
        if (old) {assert.deepEqual({html, options}, old.body); return old.receipt;}
        const receipt = {id:id(500 + posts.length)};
        operations.set(options.operationId, {body:{html, options}, receipt});
        posts.push({html, options, id:receipt.id}); return receipt;
      }
    },
    command: {
      request:async body => {
        if (body.kind === 'respond_interaction') {if (body.embed_html) embedTree(body.embed_html); updates.push(body);}
        else {reply = body; embedTree(body.action.embed_html);}
        return {id:id(8)};
      }
    }};
  const poll = id(10);
  await createCommandsHandler(client, slashCommands(module), id(9))({next:'1', rows:[{
    id:poll, actor:id(4), channel:id(2), action:{kind:'invoke', name:'poll', bot:id(3), catalog_revision:id(9), arguments:{}, expires_at_ms:Date.now()+60000},
  }]});
  assert.equal(reply.action.ephemeral, true);
  assert.match(reply.action.embed_html, /Create a poll/);
  const state = async () => JSON.parse(await readFile(new URL(`${id(1)}/${poll}.json`, directory), 'utf8'));
  const interact = async (actionId, options, user=id(4), source=id(8), interaction=id(++sequence)) => {
    await createInteractionsHandler(client, module.interactions)({next:'1', rows:[{
        id:interaction, actor:user, channel:id(2), action:{kind:'interact', action_id:actionId, bot:id(3),
          source:{post_id:source, revision:id(9), button:0}, arguments:{poll, ...options}, expires_at_ms:Date.now()+60000},
      }]});
    return interaction;
  };
  return {client, posts, updates, dismissals, state, poll, interact, stop, setupTree:embedTree(reply.action.embed_html),
    start:() => module.start(client, {signal:stop.signal, log:()=>{}}),
    restart:async () => {module = new PollsModule(directory); await module.start(client, {signal:stop.signal, log:()=>{}});},
    setup:options => interact('poll.setup', options),
    vote:(choice, user=id(5), interaction) => interact('poll.vote', {choice}, user, posts[0].id, interaction),
    async publish({live=false, allowChanges=false}={}) {
      await interact('poll.setup', config({live, allow_changes:allowChanges}));
      assert.equal(posts.length, 1);
      assert.equal(dismissals.length,1);
      assert.equal(dismissals[0].responseId,id(8),'Dismiss the private response, not the command invocation');
      assert.equal(dismissals[0].options.channelId,id(2));
      assert.notEqual(dismissals[0].options.operationId,poll);
      assert.equal(updates.length,0,'Dismissal finishes the interaction; no late card update is sent');
      assert.equal((await state()).stage, 'active');
      assert.equal(posts[0].options.text, undefined, 'Polls send only the embed with no placeholder body');
      assert.match(visibleText(posts[0].html), /Ends: [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}\s[AP]M /);
      assert.doesNotMatch(visibleText(posts[0].html), /Live rankings|Rankings hidden|Choose one option|first vote is final|No votes yet/);
    },
  };
}

test('public polls omit placeholder text and totals and restrict End poll to the creator', async t => {
  const f=await fixture(t);
  await f.publish({live:true});
  await f.vote(0);
  const html=f.updates.at(-1).embed_html;
  assert.doesNotMatch(visibleText(html), /votes? total/);
  const end=embedNodes(embedTree(html)).find(node=>node.id==='end-poll');
  assert.deepEqual(end.visibility,{version:1,condition:{op:'member',id:id(4)}});
  assert.equal(embedVisible(end.visibility,{member_id:id(4),role_ids:[],permissions:'0'}),true);
  assert.equal(embedVisible(end.visibility,{member_id:id(5),role_ids:[],permissions:'0'}),false);
  assert.equal(embedVisible(end.visibility,null),false);
  assert.match(html,/data-visible-when=/);
});

test('private poll setup exposes only Start poll as a bot callback', async t => {
  const f = await fixture(t);
  assert.ok(f.setupTree.script, 'Private setup must carry its local script');
  const nodes = node => [node, ...node.children.flatMap(nodes)];
  const callbacks = nodes(f.setupTree).filter(node => node.action || node.events || node.command);
  assert.deepEqual(callbacks.map(node => node.id), ['start']);
  assert.equal(callbacks[0].action.id,'poll.setup','Use the native action pending state');
  assert.deepEqual(f.setupTree.script.events.add, ['click']);
  assert.deepEqual(f.setupTree.script.events['remove-0'], ['click']);
  assert.equal(embedNodes(f.setupTree).filter(node=>node.field?.name==='item').length, 1);
  assert.equal(embedNodes(f.setupTree).filter(node=>node.field?.name.startsWith('option_')).length, 0);
});

test('private draft edits, validation and remount stay local until one final Start submission', async t => {
  const f = await fixture(t);
  let tree = f.setupTree, values = Object.fromEntries(embedNodes(tree).filter(node=>node.field).map(node=>[node.field.name,node.field.value ?? '']));
  const click = async (id, edits = {}, type = 'click') => {
    Object.assign(values, edits);
    const result = runLocalEmbedScript(tree, {id, type, values});
    for (const node of embedNodes(result.tree).filter(node=>node.field)) {
      const previous = embedNodes(tree).find(old=>old.id===node.id);
      if (previous.value_revision !== node.value_revision) values[node.field.name] = node.field.value;
    }
    tree = result.tree;
    if (result.submit) await f.setup({...values, step:'start'});
  };
  const notice = () => embedNodes(tree).find(node=>node.id==='notice').children.map(node=>node.text).join('');
  await click(null, {}, 'mount');
  await click('start');
  assert.match(notice(), /question/);
  await click('add', {question:'Choose <one>',item:'Tea',duration:2,unit:'hours',live:true,allow_changes:true});
  assert.equal(values.item, 'Tea', 'Add leaves the input intact for manual clearing or replacement');
  await click('start');
  assert.match(notice(), /at least two/);
  await click('add', {item:'tea'});
  assert.match(notice(), /already/);
  await click('add', {item:'é'.repeat(51)});
  assert.match(notice(), /100 UTF-8 bytes/);
  await click('add', {item:'Coffee'});
  await click('remove-0');
  assert.equal(embedNodes(tree).find(node=>node.id==='option-count').children[0].text, '1 of 10 options');
  await click('remove-0');
  assert.deepEqual(JSON.parse(values.items), [], 'Removing the last option stores a valid empty list');
  assert.ok(embedNodes(tree).filter(node=>/^option-\d+$/.test(node.id ?? '')).every(node=>node.styles.display==='none'));
  await click('add', {item:''});
  assert.match(notice(), /Enter an option/);
  await click('add', {item:'Tea'});
  await click('add', {item:'Coffee'});
  for (let index=2; index<10; index++) await click('add', {item:`Option ${index}`});
  await click('add', {item:'Eleventh'});
  assert.match(notice(), /up to 10/);
  await click('start');
  assert.match(notice(), /pending option/);
  await click('start', {item:'' ,duration:31,unit:'days'});
  assert.match(notice(), /30 days/);
  await click(null, {duration:2,unit:'hours'}, 'mount');
  assert.equal(embedNodes(tree).find(node=>node.id==='option-count').children[0].text, '10 of 10 options', 'A fresh script instance recovers the local option list');
  assert.equal(values.question, 'Choose <one>');
  assert.equal(values.live, true);
  assert.equal(values.allow_changes, true);
  assert.equal(f.updates.length, 0, 'No bot interaction while filling out the draft');
  assert.equal(f.posts.length, 0);
  assert.deepEqual((await f.state()).items, [], 'Local options were never saved by the bot');
  await click('start', {item:'Option 9'});
  assert.equal(f.dismissals.length, 1, 'Only Start poll submits a bot interaction and dismisses setup');
  assert.equal(f.updates.length, 0, 'Do not update a dismissed private card');
  assert.equal(f.posts.length, 1);
  const poll = await f.state();
  assert.equal(poll.question, values.question);
  assert.deepEqual(poll.items, JSON.parse(values.items));
  assert.equal(poll.duration, 2);
  assert.equal(poll.unit, 'hours');
  assert.equal(poll.live, true);
  assert.equal(poll.allowChanges, true);
  assert.equal(embedTree(f.posts[0].html).script, undefined, 'Public voting stays authoritative on the bot');
});

test('private setup -> hidden voting -> locked vote -> automatic public results', {timeout:5000}, async t => {
  t.mock.timers.enable({apis:['Date', 'setTimeout'], now:Date.now()});
  const f = await fixture(t);
  await f.start();
  await f.publish();
  await f.vote(0);
  await f.vote(1);
  assert.equal((await f.state()).votes[id(5)], 0);
  assert.doesNotMatch(visibleText(f.updates.at(-1).embed_html), /100%|1 vote/);
  assert.doesNotMatch(visibleText(f.updates.at(-1).embed_html), /Rankings hidden|Choose one option/);
  const sent = new Promise(resolve => {const send = f.client.message.sendEmbed; f.client.message.sendEmbed = async (...args) => {const receipt=await send(...args); resolve(); return receipt;};});
  t.mock.timers.tick(60000);
  await sent;
  assert.equal(f.posts.length, 2);
  assert.equal(f.posts[1].options.text, undefined);
  assert.match(f.posts[1].html, /Poll results/);
  assert.match(f.posts[1].html, /Tea/);
  assert.match(visibleText(f.posts[1].html), /100%/);
  await f.vote(1, id(6));
  assert.equal((await f.state()).votes[id(6)], undefined);
});

test('final setup validates limits, ownership, source and duplicates', async t => {
  const f = await fixture(t);
  await f.interact('poll.setup', config(), id(6));
  assert.deepEqual((await f.state()).items, []);
  for (const invalid of [{question:''}, {question:'x'.repeat(201)}, {duration:31,unit:'days'}, {duration:1.5}, {unit:'weeks'},
    {live:'true'}, {allow_changes:1}, {items:'bad JSON'}, {items:'{}'}, {items:'[]'}, {items:JSON.stringify(['Tea',' tea '])},
    {items:JSON.stringify(['Tea',''])}, {items:JSON.stringify(['Tea',42])}, {items:JSON.stringify(['Tea','é'.repeat(51)])},
    {items:JSON.stringify(['Tea','bad\noption'])}, {items:JSON.stringify(Array.from({length:11}, (_, index)=>String(index)))},
    {items:'x'.repeat(4097)}, {item:'Pending option'}]) {
    await f.setup(config(invalid));
    assert.ok(f.updates.at(-1).updates?.[0].text || f.updates.at(-1).embed_html, 'Invalid final config returns a notice');
    assert.equal(f.posts.length, 0);
    assert.equal(f.dismissals.length,0,'Invalid configuration keeps the setup open');
    assert.deepEqual((await f.state()).items, []);
  }
  await f.setup({step:'add', item:'Old callback'});
  assert.deepEqual((await f.state()).items, [], 'Draft edits are no longer handled by the bot');
  f.client.permission.can=async()=>false;
  await f.setup(config());
  assert.match(f.updates.at(-1).embed_html, /permission/);
  assert.equal(f.dismissals.length,0,'Denied publishing keeps the setup open');
  f.client.permission.can=async()=>true;
  const items=['Tea','<script>bad</script>', ...Array.from({length:8}, (_, index)=>`Option ${index}`)];
  await f.setup(config({items:JSON.stringify(items)}));
  assert.equal(f.posts.length, 1);
  assert.deepEqual((await f.state()).items, items);
  await f.interact('poll.setup', config(), id(4), id(80));
  await f.setup(config());
  assert.equal(f.posts.length, 1, 'old setup never starts a second poll');
  await f.interact('poll.vote', {choice:0}, id(5), id(80));
  await f.vote(-1);
  await f.vote(10);
  assert.deepEqual((await f.state()).votes, {});
  assert.match(f.posts[0].html, /&lt;script&gt;/);
});

test('uncertain publication and results delivery recover with identical operation bodies', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.now()});
  const f = await fixture(t);
  const send = f.client.message.sendEmbed;
  let fail = true;
  f.client.message.sendEmbed = async (...args) => {const result=await send(...args); if (fail) {fail=false; throw new Error('Response lost');} return result;};
  await assert.rejects(f.setup(config()), /Response lost/);
  assert.equal((await f.state()).stage, 'publishing');
  await f.restart();
  assert.equal(f.posts.length, 1);
  fail=true;
  t.mock.timers.tick(60000);
  await f.restart();
  assert.equal((await f.state()).stage, 'closed');
  assert.equal((await f.state()).resultPost, null);
  await f.restart();
  assert.equal(f.posts.length, 2);
  assert.doesNotMatch(visibleText(f.posts[1].html), /No votes/);
  assert.match(visibleText(f.posts[1].html), /0 votes/);
  assert.ok((await f.state()).resultPost);
});

test('failed private dismissal retries without duplicating the poll or delaying results', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.now()});
  const f=await fixture(t), attempts=[];
  const dismiss=f.client.message.dismissPrivateReply;
  f.client.message.dismissPrivateReply=async (responseId,options)=>{attempts.push({responseId,options});throw new Error('Dismissal unavailable');};
  await assert.rejects(f.setup(config()),/Dismissal unavailable/);
  assert.equal(f.posts.length,1);
  assert.equal((await f.state()).stage,'active');
  assert.equal(f.updates.length,0);
  t.mock.timers.tick(60000);
  await f.restart();
  assert.equal(f.posts.length,2,'Public results still post if private dismissal is unavailable');
  assert.equal((await f.state()).setupDismissed,undefined);
  f.client.message.dismissPrivateReply=async (responseId,options)=>{attempts.push({responseId,options});return dismiss(responseId,options);};
  await f.restart();
  assert.equal(f.posts.length,2);
  assert.equal((await f.state()).setupDismissed,true);
  assert.ok(attempts.every(attempt=>JSON.stringify(attempt)===JSON.stringify(attempts[0])),'Dismissal retries preserve the response and operation IDs');
});

test('bot shutdown cancels pending poll timers', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout'], now:Date.now()});
  const f = await fixture(t);
  await f.start();
  await f.publish();
  f.stop.abort();
  t.mock.timers.tick(60000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.posts.length, 1);
});

test('only the creator can end a poll early; results post once and further votes are rejected', async t => {
  t.mock.timers.enable({apis:['Date', 'setTimeout'], now:Date.now()});
  const f = await fixture(t);
  await f.start();
  await f.publish();
  await f.vote(0);
  const end = (user=id(4), source=f.posts[0].id) => f.interact('poll.vote', {step:'end'}, user, source);
  await end(id(5));
  await end(id(4), id(80));
  assert.equal((await f.state()).stage, 'active');
  assert.equal(f.posts.length, 1);
  await end();
  const closed = await f.state();
  assert.ok(Date.now() < closed.endsAt, 'creator closes before the deadline');
  assert.equal(closed.stage, 'closed');
  assert.equal(f.posts.length, 2);
  assert.match(f.posts[1].html, /Poll results/);
  assert.match(visibleText(f.posts[1].html), /100%/);
  assert.doesNotMatch(f.updates.at(-1).embed_html, /data-action/);
  await f.vote(1, id(6));
  assert.deepEqual((await f.state()).votes, closed.votes);
  await end();
  t.mock.timers.tick(60000);
  await f.restart();
  assert.equal(f.posts.length, 2, 'repeat clicks, deadline and restart do not duplicate results');
});

test('early closure persists and retries uncertain results before the original deadline', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.now()});
  const f = await fixture(t);
  await f.publish();
  const send=f.client.message.sendEmbed;
  f.client.message.sendEmbed=async (...args)=>{await send(...args); throw new Error('Response lost');};
  await assert.rejects(f.interact('poll.vote', {step:'end'}, id(4), f.posts[0].id), /Response lost/);
  assert.equal((await f.state()).stage, 'closed');
  assert.equal((await f.state()).resultPost, null);
  f.client.message.sendEmbed=send;
  await f.restart();
  assert.ok((await f.state()).resultPost);
  assert.equal(f.posts.length, 2);
});

test('live rankings, changeable votes, concurrent voters, replay and restart recovery', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.now()});
  const f = await fixture(t);
  await f.publish({live:true, allowChanges:true});
  const first = await f.vote(0);
  await f.vote(1);
  await f.vote(0, id(5), first);
  assert.equal((await f.state()).votes[id(5)], 1, 'replayed older vote cannot undo a change');
  await Promise.all([f.vote(0,id(6)), f.vote(1,id(7))]);
  assert.equal(Object.keys((await f.state()).votes).length, 3);
  assert.match(visibleText(f.updates.at(-1).embed_html), /67%/);
  t.mock.timers.tick(60000);
  await f.restart();
  assert.equal(f.posts.length, 2, 'overdue results are posted on startup');
  await f.restart();
  assert.equal(f.posts.length, 2, 'results are posted once');
});
