import {accessPage} from './helpers/event-server.mjs';
import {eventResponse} from './helpers/event-server.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {WelcomeLeaveModule} from '../.build/modules/welcome-leave.js';
import {slashCommands} from '@pulchra/standard-library/commands';
import {runClient} from '@pulchra/standard-library';
import {createClient} from '@pulchra/standard-library';
import {embedTree, updateTree} from './helpers/embed-tree.mjs';
import {embedNodes, runLocalEmbedScript} from './helpers/local-embed-script.mjs';

const id = n => n.toString(16).padStart(64, '0');

test('500-channel search and selection run locally; only Save submits and stale choices are rejected', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'welcome-channels-'));
  t.after(() => rm(directory, {recursive:true,force:true}));
  const module = new WelcomeLeaveModule(pathToFileURL(directory + path.sep));
  let reads = 0, fail = false, tree, html;
  const channels = Array.from({length:500}, (_,i) => ({id:id(i+1),name:`channel-${String(i+1).padStart(3,'0')}`}));
  const client = {communityId:id(900),
    permission: {
      can:async () => true
    },
    channel: {
      listCommunity:async cursor => {
        ++reads; if (fail) throw new Error('Unavailable');
        const offset = Number(cursor ?? 0);
        return {channels:channels.slice(offset,offset+100),nextCursor:offset+100 < channels.length ? String(offset+100) : null};
      }
    }};
  const show = async () => module.manage({client,replyPrivate:async content=>{html=content.embedHtml;tree=embedTree(html);}});
  const values = () => Object.fromEntries(embedNodes(tree).filter(n=>n.field).map(n=>[n.field.name,n.field.value ?? '']));
  const node = id => embedNodes(tree).find(n=>n.id===id);
  const local = (id,type='click', extra={}) => {
    const result=runLocalEmbedScript(tree,{id,type,values:{...values(),...extra}});
    assert.equal(result.submit,false);tree=result.tree;
  };
  const context = options => ({client,options,update:async response=>{tree=updateTree(tree,response);}});
  await show(); local(null,'mount');
  assert.equal(reads,5);
  assert.ok(Buffer.byteLength(html)<=65536);
  assert.ok(Buffer.byteLength(JSON.stringify({text:'Welcome & goodbye settings.',embed_html:html}))+1024 <=32768, 'Private reply fits the signed-record limit with envelope headroom');
  assert.ok(Buffer.byteLength(tree.script.source)<=16384);
  assert.ok(!embedNodes(tree).some(n=>n.events?.input || n.events?.expand || n.image));
  local('channel-trigger');
  local('channel-query','input',{query:'#CHANNEL-499'});
  assert.equal(node('choose-0').children[0].text,'#channel-499');
  assert.equal(node('choose-1').styles.display,'none');
  local('choose-0','click',{query:'#CHANNEL-499'});
  assert.equal(node('channel-choice').field.value,'498');
  assert.equal(node('channel-trigger').children[0].text,'#channel-499');
  assert.equal(node('channel-popup').styles.display,'none');
  assert.equal((await module.settings(client)).channelId,null);
  local('channel-query','input',{query:'missing'});
  assert.equal(node('channel-results').children[0].text,'No matching channels.');
  local(null,'mount');
  assert.equal(node('channel-choice').field.value,'498','Selection survives worker remount');
  assert.equal(reads,5,'Typing and selecting make no directory reads or bot callbacks');
  const draft=values();
  await module.save(context(draft));
  assert.equal((await module.settings(client)).channelId,id(499));
  channels.unshift({id:id(999),name:'aardvark'}); module.invalidateChannels(client);
  await module.save(context(draft));
  assert.match(node('notice').children[0].text,/channel list changed/);
  assert.equal((await module.settings(client)).channelId,id(499));
  module.invalidateChannels(client);fail=true; await show();
  assert.match(html,/Channels unavailable/);
  fail=false; await show();local(null,'mount');
  assert.equal(node('choose-0').children[0].text,'#aardvark','Failed reads do not poison the cache');
});

test('manage supplies a private scripted card; Save validates permissions and persists the draft', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'welcome-leave-picker-'));
  t.after(() => rm(directory, {recursive:true,force:true}));
  const module = new WelcomeLeaveModule(pathToFileURL(directory + path.sep));
  let tree, allowed=false;
  const client = {communityId:id(3),
    permission: {
      can:async()=>allowed
    },
    channel: {
      listCommunity:async()=>({channels:[{id:id(1499),name:'introductions'}],nextCursor:null})
    }};
  await module.manage({client,replyPrivate:async content=>{tree=embedTree(content.embedHtml);}});
  const values=()=>Object.fromEntries(embedNodes(tree).filter(n=>n.field).map(n=>[n.field.name,n.field.value ?? '']));
  tree=runLocalEmbedScript(tree,{id:'choose-0',type:'click',values:values()}).tree;
  const options=values(), context={client,options,update:async response=>{tree=updateTree(tree,response);}};
  await module.save(context);
  assert.equal((await module.settings(client)).channelId,null);
  assert.match(embedNodes(tree).find(n=>n.id==='notice').children[0].text,/Share media/);
  allowed=true;await module.save(context);
  assert.equal((await module.settings(client)).channelId,id(1499));
  assert.deepEqual(slashCommands(module).map(c=>c.name),['welcome_leave manage']);
});

test('callbacks update the same private card, register no save command, retry exactly, and persist notification settings', {timeout: 12000}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'welcome-leave-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const controller = new AbortController(); t.after(() => controller.abort());
  const module = new WelcomeLeaveModule(pathToFileURL(directory + path.sep));
  await writeFile(path.join(directory, `${id(3)}.json`), JSON.stringify({welcomeEnabled:false,leaveEnabled:true,channelId:id(8)}));
  const posts = [], replies = [], updates = [], attempts = [];
  let send, revision, sourceId, html, commandSent = false, enableSent = false, pauseSent = false, enabled = false, polls = 0;
  const interaction = (enable, sequence) => {
    const buttons = [...html.matchAll(/<button data-id="([^"]+)" data-events="([^"]+)"[^>]*data-args="([^"]*)"[^>]*>/g)];
    const decode = value => JSON.parse(value.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
    const button = buttons.findIndex(row => decode(row[3]).message === 'welcome' && decode(row[3]).enabled === enable);
    const definition = decode(buttons[button][2]).click;
    assert.equal(definition.id, 'welcome_leave.save');
    assert.equal(definition.required_permissions, '549755813888');
    return {id: id(sequence), actor: id(2), channel: id(4), action: {kind: 'interact', bot: id(1), action_id: definition.id,
        source: {post_id: sourceId, button: 0, element: buttons[button][1], event: 'click', revision: createHash('sha256').update(html).digest('hex')},
        arguments: {...decode(buttons[button][3]), channel: id(8)}, expires_at_ms: Date.now() + 60000}};
  };
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const answer = value => {res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));};
    if (req.url.endsWith('/native/replay/access')) return answer(accessPage([id(4)]));
    if (req.url.endsWith('/native/anonymous-channels')) return answer({rows: body.channel_ids.map(channel_id => ({channel_id, enabled: false}))});
    if(req.url.endsWith('/replay/messages'))return answer({cursor:'baseline',resync_required:true,changes:[]});
    if(req.url.endsWith('/replay/channels'))return answer({cursor:'channels-baseline',resync_required:true,changes:[]});
    if(req.url.endsWith('/events')) {
      send=eventResponse(res,body.subscriptions);
      send('commands',{next:'1',rows:[{id:id(101),actor:id(2),channel:id(4),action:{kind:'invoke',bot:id(1),name:'welcome_leave manage',arguments:{},catalog_revision:revision,expires_at_ms:Date.now()+60000}}]});return;
    }
    if (req.url.endsWith('/query')) return answer({kind: 'channels', args: {value: {rows: [{channel_id: id(8), name: 'welcome'}], next_cursor: null}}});
    if (req.url.endsWith('/assets')) {
      if (body.kind === 'community') return answer({name:'Garden',description:'',icon:null,banner:null});
      assert.deepEqual(body, {kind: 'member', member_id: id(9)});
      // The new member API excludes departed members; goodbye must still send.
      if (posts.length) {res.writeHead(404); return res.end('{}');}
      return answer({id: id(9), display_name: 'Ada', username: 'ada', description: null, state: 'active', roles: [], avatar: null});
    }
    if (req.url.endsWith('/admin')) return answer(body.kind === 'list_members'
      ? {kind:'members',rows:body.filter.search ? [{id:body.filter.search,state:'removed',admission_record:{event_id:id(99),proposed_at_ms:String(Date.UTC(2024,0,1))}}] : [],next_cursor:null,total_matches:3}
      : {kind: 'inspection', access: {effective: '549755814019', denial: null}});
    if (req.url.endsWith('/bot-commands')) {
      if (body.kind === 'own_catalog') return answer({record: null});
      if (body.action?.kind === 'register') {
        assert.deepEqual(body.action.commands.map(command => command.name), ['welcome_leave manage']);
        revision = body.operation_id; return answer({id: revision});
      }
      if (body.kind === 'pending') {
        const rows = commandSent ? [] : [{id: id(101), actor: id(2), channel: id(4), action: {
            kind: 'invoke', bot: id(1), name: 'welcome_leave manage', arguments: {}, catalog_revision: revision, expires_at_ms: Date.now() + 60000}}];
        commandSent = true; return answer({rows, next: '1'});
      }
      if (body.kind === 'pending_interactions') {
        let rows = [];
        if (html && !enableSent) {rows = [interaction(true, 150)]; enableSent = true;}
        else if (posts.length === 2 && !pauseSent) {rows = [interaction(false, 151)]; pauseSent = true;}
        return answer({rows, next: String(++polls), can_use: false});
      }
      if (body.kind === 'respond_interaction') {
        attempts.push(body);
        if (attempts.length === 1) {res.writeHead(503); return res.end('{}');}
        if (attempts.length === 2) assert.deepEqual(attempts[0], body);
        assert.ok([id(150), id(151)].includes(body.interaction_id));
        html = body.embed_html; updates.push(body);
        assert.match(html, /Saved\./);
        enabled = body.interaction_id === id(150);
        assert.match(html, enabled ? />On<\/button>/ : />Off<\/button>/);
        answer({kind: 'accepted', id: id(200 + updates.length)});
        if (!enabled) controller.abort();
        else send('members',{cursor:'1',resync_required:false,changes:['member.joined','member.left','member.updated'].map((type,i)=>({id:id(210+i),type,entity_id:id(9)}))});
        return;
      }
      assert.equal(body.action.kind, 'respond');
      assert.equal(body.action.ephemeral, true);
      assert.equal(typeof body.action.embed_html, 'string', 'Manage must return its settings card');
      replies.push(body.action); html = body.action.embed_html;
      sourceId = createHash('sha256').update('pulchra:bot-command-response:1').update(Buffer.from(body.action.invocation, 'hex')).digest('hex');
      answer({id: sourceId}); send('interactions',{next:'1',rows:[interaction(true,150)]}); return;
    }
    if (req.url.endsWith('/changes')) return answer({event: 'snapshot', cursor: id(6), snapshot: {messages: []}});
    if (req.url.includes('/changes?')) return;
    if (req.url.endsWith('/replay/members')) return answer({cursor: '1', resync_required: false, changes: enabled ?
      ['member.joined', 'member.left', 'member.updated'].map((type, i) => ({id: id(210 + i), type, entity_id: id(9)})) : []});
    if (req.url.endsWith('/messages')) {posts.push(body); answer({id: body.operation_id}); if(posts.length===2)send('interactions',{next:'2',rows:[interaction(false,151)]});return;}
    assert.fail(`Unexpected route ${req.url}`);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  await runClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(3)}`,
    token: id(5), channel_id: id(4), author_id: id(1), community_access: true}, {
    profile: {displayName: 'Welcome test'}, commands: slashCommands(module),
    interactions: {'welcome_leave.save': context => module.save(context)},
    onMemberChange: module.onMemberChange.bind(module),
  }, {signal: controller.signal, log: () => {}});
  assert.equal(replies.length, 1, 'Only the opening command creates a private reply');
  assert.equal(updates.length, 2, 'Enable and pause update that card');
  assert.equal(posts.length, 2, 'Only member notices are posted publicly');
  assert.ok(posts.every(post => post.channel_id === id(8)));
  assert.match(posts[0].embed_html, /Welcome,/); assert.match(posts[1].embed_html, /Goodbye,/);
  for (const post of posts) assert.equal(embedNodes(embedTree(post.embed_html)).find(node=>node.tag==='member-name').attributes['data-member-id'],id(9));
  assert.deepEqual(await new WelcomeLeaveModule(pathToFileURL(directory + path.sep)).settings({communityId: id(3)}), {welcomeEnabled: false, leaveEnabled: true, channelId: id(8)});
});

test('settings reject invalid destinations, require access, isolate communities and preserve enabled state on restart', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'welcome-leave-settings-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const settingsRoot = pathToFileURL(directory + path.sep);
  const module = new WelcomeLeaveModule(settingsRoot);
  const replies = [], posts = [];
  let allowed = true;
  const client = {communityId: id(3),
    permission: {
      can: async () => allowed
    },
    channel: {
      listCommunity: async () => ({channels: [{id: id(8), name: 'welcome'}], nextCursor: null})
    },
    member: {
      getName: async () => 'Ada',
      getAdmissionTime: async () => Date.UTC(2024,0,1)
    },
    community: {
      getName: async () => 'Garden',
      getMemberCount: async () => 3
    },
    message: {
      sendEmbed: async (html, options) => {posts.push({html, ...options}); return {id: id(1)};}
    }};
  const context = options => ({client, options, update: async html => replies.push(typeof html === 'string' ? html : html.map(patch => patch.text ?? '').join(' '))});
  await module.save(context({message:'welcome', enabled: 'true', channel: id(8)}));
  assert.match(replies.at(-1), /Choose a welcome or leave/);
  await module.save(context({message:'welcome', enabled: true}));
  assert.match(replies.at(-1), /First select/);
  await module.save(context({message:'welcome', enabled: true, channel:''}));
  assert.match(replies.at(-1), /First select/);
  await module.save(context({message:'welcome', channel: '../wrong', enabled: true}));
  assert.match(replies.at(-1), /Select a channel/);
  allowed = false;
  await module.save(context({message:'welcome', channel: id(8), enabled: true}));
  assert.match(replies.at(-1), /Share media/);
  assert.deepEqual(await module.settings(client), {welcomeEnabled: false, leaveEnabled: false, channelId: null});
  allowed = true;
  await module.save(context({message:'welcome', channel: id(8), enabled: true}));
  const restarted = new WelcomeLeaveModule(settingsRoot);
  assert.deepEqual(await restarted.settings(client), {welcomeEnabled: true, leaveEnabled: false, channelId: id(8)});
  assert.deepEqual(await restarted.settings({communityId: id(4)}), {welcomeEnabled: false, leaveEnabled: false, channelId: null});
  await restarted.onMemberChange({id: id(50), entityId: id(9), type: 'member.joined'}, client);
  assert.equal(posts.at(-1).channelId, id(8));
  const count = posts.length;
  await restarted.onMemberChange({id: id(51), entityId: id(9), type: 'member.updated'}, client);
  allowed = false;
  await restarted.onMemberChange({id: id(52), entityId: id(9), type: 'member.left'}, client);
  assert.equal(posts.length, count);
  await module.save(context({message:'welcome', channel: id(10), enabled: true}));
  assert.deepEqual(await module.settings(client), {welcomeEnabled: true, leaveEnabled: false, channelId: id(8)}, 'Rejected Save must not partially change either setting');
  await module.save(context({message:'welcome', channel: id(8), enabled: false}));
  assert.deepEqual(await module.settings(client), {welcomeEnabled: false, leaveEnabled: false, channelId: id(8)}, 'Disabling still works after the destination loses send permission');
  await module.save(context({message:'welcome', enabled: false}));
  assert.deepEqual(await module.settings(client), {welcomeEnabled: false, leaveEnabled: false, channelId: null});
});

test('channel-scoped clients cannot request a different destination', async () => {
  const client = createClient({endpoint: `http://127.0.0.1:1/v1/communities/${id(3)}`,
    token: id(5), channel_id: id(4), author_id: id(1)});
  await assert.rejects(client.message.sendEmbed('<div><p>Hello</p></div>', {text: 'Hello', channelId: id(8)}), /requires community access/);
});
