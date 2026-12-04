import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {WelcomeLeaveModule} from '../.build/modules/welcome-leave.js';
import {embedTree, updateTree} from './helpers/embed-tree.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createClient} from '@pulchra/standard-library';
import {createInteractionsHandler} from '../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';

const id = n => n.toString(16).padStart(64, '0');
const nodes = tree => [tree, ...tree.children.flatMap(nodes)];
async function fixture(t) {
  const directory = pathToFileURL((await mkdtemp(path.join(tmpdir(), 'welcome-controls-'))) + path.sep);
  t.after(() => rm(directory, {recursive:true, force:true}));
  const module = new WelcomeLeaveModule(directory), posts = [], privateReplies = [];
  let tree;
  const client = {communityId:id(1),
    permission: {
      can:async()=>true
    },
    member: {
      getName:async()=> 'Ada <Lovelace>',
      getAdmissionTime:async()=>Date.UTC(2024,0,1)
    },
    community: {
      getName:async()=> 'Garden & <Friends>',
      getMemberCount:async()=>3
    },
    channel: {
      listCommunity:async()=>({channels:[{id:id(2),name:'general'}],nextCursor:null})
    },
    message: {
      sendEmbed:async(html,options)=>{posts.push({html,options});return {id:id(3)};}
    }};
  const context = options => ({id:id(10),channelId:id(9),client,userId:id(4),options,source:{post_id:id(5)},
    replyPrivate:async content=>{privateReplies.push({html:content.embedHtml});},
    update:async content=>{tree=updateTree(tree,content);}});
  await module.manage({client,replyPrivate:async content=>{tree=embedTree(content.embedHtml);}});
  return {module,client,posts,privateReplies,directory,context,tree:()=>tree};
}

test('welcome and leave controls save independently and gate their own events', async t => {
  const f = await fixture(t);
  const controls = nodes(f.tree());
  for (const key of ['welcome-enabled','leave-enabled','preview-welcome','preview-leave']) {
    const button = controls.find(node=>node.id===key);
    assert.ok(button, `Missing ${key} button`);
    assert.equal((button.action ?? button.events.click).required_permissions, '549755813888');
  }
  for (const [welcomeEnabled,leaveEnabled] of [[true,false],[false,true],[true,true],[false,false]]) {
    await f.module.save(f.context({message:'welcome',enabled:welcomeEnabled,channel:id(2)}));
    await f.module.save(f.context({message:'leave',enabled:leaveEnabled,channel:id(2)}));
    assert.deepEqual(await f.module.settings(f.client),{welcomeEnabled,leaveEnabled,channelId:id(2)});
    f.posts.length=0;
    await f.module.onMemberChange({id:id(6),entityId:id(4),type:'member.joined'},f.client);
    await f.module.onMemberChange({id:id(7),entityId:id(4),type:'member.left'},f.client);
    assert.equal(f.posts.length,Number(welcomeEnabled)+Number(leaveEnabled));
    assert.equal(f.posts.some(post=>post.html.includes('Welcome,')),welcomeEnabled);
    assert.equal(f.posts.some(post=>post.html.includes('Goodbye,')),leaveEnabled);
    assert.ok(f.posts.every(post=>post.options.text===undefined),'Notices omit accompanying text');
  }
});

test('previews post the exact notice as a separate message without changing settings or dialog controls', async t => {
  t.mock.method(Date,'now',()=>Date.UTC(2026,3,5,6,7,8));
  const f=await fixture(t);
  const before=await f.module.settings(f.client);
  for(const message of ['welcome','leave']) {
    const dialog = structuredClone(f.tree());
    await f.module.preview(f.context({message,channel:id(2)}));
    assert.deepEqual(await f.module.settings(f.client),before);
    assert.equal(f.posts.length,0, 'Preview must never send a public message');
    assert.equal(f.privateReplies.length,1);
    assert.deepEqual(f.tree(),dialog, 'Private preview leaves the source card unchanged');
    assert.ok(!nodes(f.tree()).some(node=>node.id==='message-preview'));
    const preview=f.privateReplies[0];
    assert.match(preview.html,/Garden &amp; &lt;Friends&gt;/);
    assert.ok(!preview.html.includes('OUR COMMUNITY'));
    await f.module.save(f.context({message,enabled:true,channel:id(2)}));
    await f.module.onMemberChange({id:id(8),entityId:id(4),type:message==='welcome'?'member.joined':'member.left'},f.client);
    assert.equal(preview.html,f.posts[0].html,'Preview must use the same markup as the delivered notice');
    const images=nodes(embedTree(preview.html)).filter(node=>node.image).map(node=>node.image.asset);
    assert.deepEqual(images,[{kind:'community_banner'},{kind:'community_icon'},{kind:'member_avatar',member_id:id(4)}]);
    assert.ok(!preview.html.includes('<Lovelace>'));
    await f.module.save(f.context({message,enabled:false,channel:null}));
    f.posts.length=0; f.privateReplies.length=0;
  }
});

test('preview clicks use private interaction responses through the production client and retry safely', async t => {
  t.mock.method(Date,'now',()=>Date.UTC(2026,3,5,6,7,8));
  const f = await fixture(t), requests = [], delivered = new Map(), rows = [];
  let retry = true;
  const server = createServer(async (req,res) => {
    let raw=''; for await (const chunk of req) raw+=chunk;
    const body=JSON.parse(raw); requests.push({url:req.url,body});
    res.setHeader('Content-Type','application/json');
    if(req.url.endsWith('/bot-commands')) {
      assert.equal(body.kind,'respond_interaction_ephemeral');
      assert.deepEqual(Object.keys(body).sort(),['embed_html','interaction_id','kind']);
      if(retry) {retry=false;res.statusCode=503;res.end('{}');return;}
      const previous=delivered.get(body.interaction_id);
      if(previous) assert.deepEqual(body,previous);
      delivered.set(body.interaction_id,body);
      res.end(JSON.stringify({kind:'accepted',id:body.interaction_id}));return;
    }
    if(req.url.endsWith('/admin')) {res.end(JSON.stringify({kind:'members',rows:body.filter.search
      ? [{id:body.filter.search,state:'removed',admission_record:{event_id:id(99),proposed_at_ms:String(Date.UTC(2024,0,1))}}] : [],next_cursor:null,total_matches:3}));return;}
    assert.ok(req.url.endsWith('/assets'),'Preview must not call public message routes: '+req.url);
    res.end(JSON.stringify(body.kind==='community'
      ? {name:'Garden & <Friends>',description:'',icon:null,banner:null}
      : {id:body.member_id,display_name:'Ada',username:'ada',roles:[]}));
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const client=createClient({endpoint:`http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`,
    token:id(6),channel_id:id(9),author_id:id(7),community_access:true});
  const handlers={'welcome_leave.preview':context=>f.module.preview(context)};
  const handle=createInteractionsHandler(client,handlers);
  for (const [index,message] of ['welcome','leave'].entries()) {
    const button=nodes(f.tree()).find(node=>node.id===`preview-${message}`);
    assert.equal(button.events,undefined,'Native actions activate the pending state');
    const row={id:id(30+index),actor:id(4),channel:id(9),action:{kind:'interact',bot:id(7),action_id:button.action.id,
        source:{post_id:id(5),button:0,revision:f.tree().revision,element:button.id,event:'click'},
        arguments:{message,channel:id(2)},expires_at_ms:Date.now()+60000}};
    rows.push(row); await handle({next:String(index+1),rows:[row,row]});
  }
  const replies=[...delivered.values()];
  assert.equal(replies.length,2,'Each click creates a separate private reply');
  assert.match(replies[0].embed_html,/Welcome,/); assert.match(replies[1].embed_html,/Goodbye,/);
  for(const reply of replies) {
    const member=nodes(embedTree(reply.embed_html)).find(node=>node.tag==='member-name');
    assert.equal(member.attributes['data-member-id'],id(4));
    assert.ok(Buffer.byteLength(JSON.stringify(reply))+1024<=32768);
  }
  const attempts=requests.filter(r=>r.url.endsWith('/bot-commands')).map(r=>r.body);
  assert.deepEqual(attempts[0],attempts[1],'Transient failures retry the same private response');
  await createInteractionsHandler(client,handlers)({next:'1',rows:[rows[0]]});
  assert.equal(delivered.size,2,'Restart retries reuse the interaction identity');
});

test('welcome member numbers use correct ordinals and omit unavailable counts', async t => {
  const f=await fixture(t);
  for(const [count,ordinal] of [[1,'1st'],[2,'2nd'],[3,'3rd'],[4,'4th'],[11,'11th'],[12,'12th'],[13,'13th'],[21,'21st'],[22,'22nd'],[23,'23rd'],[111,'111th'],[112,'112th'],[113,'113th'],[1003,'1,003rd']]) {
    f.client.community.getMemberCount=async()=>count;
    await f.module.preview(f.context({message:'welcome'}));
    assert.ok(f.privateReplies.at(-1).html.includes(`You’re the ${ordinal} member of the community.`));
  }
  for(const lookup of [async()=>0,async()=>{throw new Error('Directory unavailable');}]) {
    f.client.community.getMemberCount=lookup;
    await f.module.preview(f.context({message:'welcome'}));
    assert.doesNotMatch(f.privateReplies.at(-1).html,/member of the community/);
    assert.match(f.privateReplies.at(-1).html,/Welcome,/);
  }
  let countReads=0;
  f.client.community.getMemberCount=async()=>{++countReads;return 3;};
  await f.module.preview(f.context({message:'leave'}));
  assert.equal(countReads,0,'Goodbye does not query the member count');
  assert.doesNotMatch(f.privateReplies.at(-1).html,/member of the community/);
});

test('community labels follow renames and disappear when metadata is unavailable', async t => {
  const f=await fixture(t);
  f.client.community.getName=async()=> 'Renamed community';
  await f.module.preview(f.context({message:'welcome'}));
  assert.match(f.privateReplies.at(-1).html,/Renamed community/);
  for (const lookup of [async()=>'',async()=>{throw new Error('Unavailable');}]) {
    f.client.community.getName=lookup;
    await f.module.preview(f.context({message:'welcome'}));
    assert.doesNotMatch(f.privateReplies.at(-1).html,/Renamed community|OUR COMMUNITY|letter-spacing:0.5px/);
    assert.match(f.privateReplies.at(-1).html,/Welcome,/);
  }
});

test('existing enabled setting migrates to both toggles and subsequent saves keep only the new fields', async t => {
  const f=await fixture(t), file=new URL(`${id(1)}.json`,f.directory);
  await writeFile(file,JSON.stringify({enabled:true,channelId:id(2)}));
  assert.deepEqual(await f.module.settings(f.client),{welcomeEnabled:true,leaveEnabled:true,channelId:id(2)});
  await f.module.save(f.context({message:'welcome',enabled:false,channel:id(2)}));
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),{welcomeEnabled:false,leaveEnabled:true,channelId:id(2)});
  const restarted=new WelcomeLeaveModule(f.directory);
  assert.deepEqual(await restarted.settings(f.client),{welcomeEnabled:false,leaveEnabled:true,channelId:id(2)});
});
