import {accessPage} from './helpers/event-server.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, mkdir, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {LocalAI} from '../desktop/ai.mjs';
import {MorsReplyModule} from '../.build/modules/morsreply.js';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {runClient} from '@pulchra/standard-library';
import {embedTree, updateTree} from './helpers/embed-tree.mjs';
import {slashCommands} from '@pulchra/standard-library/commands';

const id=n=>n.toString(16).padStart(64,'0');
const row=(n,author,parent=null)=>({post_id:'post05_'+id(n),channel_id:'channel05_'+id(4),author_profile_id:'profile05_'+id(author),reply_to_post_id:parent===null?null:'post05_'+id(parent)});
async function fixture(t) {
  const root=pathToFileURL(await mkdtemp(path.join(tmpdir(),'morsreply-'))+path.sep);
  t.after(()=>rm(root,{recursive:true,force:true}));
  const aiRequests=[], tokenChecks=[], typing=[];let aiStatus=200,aiContent='A generated reply.',hang=false,capacity=4096,aiDelay=0;
  const aiServer=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=raw?JSON.parse(raw):{};
    const answer=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
    if(req.url==='/props')return answer({default_generation_settings:{n_ctx:capacity}});
    if(req.url==='/apply-template')return answer({prompt:JSON.stringify(body.messages)});
    if(req.url==='/tokenize') {
      assert.equal(body.add_special,true);assert.equal(body.parse_special,true);
      tokenChecks.push(body.content);
      return answer({tokens:Array(Buffer.byteLength(body.content)).fill(1)});
    }
    assert.equal(req.url,'/v1/chat/completions');assert.equal(req.method,'POST');
    assert.ok(Buffer.byteLength(JSON.stringify(body.messages))+body.max_tokens+64<=capacity,'Formatted prompt plus reserved output must fit');
    aiRequests.push(body);
    if(hang)return;
    if(aiDelay)await new Promise(resolve=>setTimeout(resolve,aiDelay));
    res.writeHead(aiStatus,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:aiContent}}]}));
  });
  aiServer.listen(0,'127.0.0.1');await once(aiServer,'listening');
  t.after(()=>{aiServer.closeAllConnections();aiServer.close();});
  const aiFile=new URL('ai.json',root);
  const aiSettings={baseUrl:`http://127.0.0.1:${aiServer.address().port}/v1`,model:'test-qwen',systemPrompt:'Be concise.',timeoutMs:1000};
  await writeFile(aiFile,JSON.stringify(aiSettings));
  const module=new MorsReplyModule(root,aiFile), sent=[],notices=[],queries=[];
  let rows=[],bot=false,allowed=true;
  const client={communityId:id(1),
    authorId:id(2),
    channelId:id(4),
    permission: {
      can:async()=>allowed
    },
    message: {
      setTyping:async active=>{typing.push(active);}
    },
    member: {
      get:async()=>({display_name:'Ada $&',username:'ada',roles:bot?[{kind:'bot'}]:[]})
    },
    community: {
      query:async query=>{queries.push(query);return {kind:'posts',args:{value:{rows,next_cursor:null}}};}
    }};
  let tree;
  const context={client,replyPrivate:async reply=>{notices.push(reply);tree=embedTree(reply.embedHtml);}};
  const nodes=node=>[node,...node.children.flatMap(nodes)];
  const action=async(step,args={})=>{
    await module.manage(context);
    const revision=nodes(tree).find(n=>n.field?.name==='revision').field.value;
    await module.update({client,options:{revision,step,...args},update:async response=>{tree=updateTree(tree,response);}});
  };
  const message=(text,n=10,author=3)=>({id:id(n),text,authorId:id(author),channelId:id(4),reply:async text=>sent.push(text)});
  return {root,aiFile,aiSettings,aiRequests,tokenChecks,typing,module,client,context,message,sent,notices,queries,action,tree:()=>tree,setRows:value=>rows=value,setBot:value=>bot=value,setAllowed:value=>allowed=value,setCapacity:value=>capacity=value,
    setAi:({status=200,content='A generated reply.',stall=false,delay=0}={})=>{aiStatus=status;aiContent=content;hang=stall;aiDelay=delay;}};
}

test('morsreply manage is administrator-only; its toggle is durable and scoped to the community',async t=>{
  const f=await fixture(t), commands=slashCommands(f.module);
  assert.deepEqual(commands.map(c=>c.name).sort(),['morsreply manage']);
  assert.ok(commands.every(c=>c.requiredPermissions==='549755813888'));
  await f.module.onMessage(f.message('<@profile05_'+id(2)+'>'),f.client);
  assert.deepEqual(f.sent,[]);assert.deepEqual(f.queries,[]);
  await f.action('toggle',{enabled:true});
  const restarted=new MorsReplyModule(f.root,f.aiFile);
  await restarted.onMessage(f.message('Hi <@profile05_'+id(2)+'>'),f.client);
  assert.deepEqual(f.sent,['A generated reply.']);
  assert.equal(f.aiRequests.length,1);
  assert.deepEqual(f.aiRequests[0],{model:'test-qwen',messages:[{role:'system',content:'Be concise.'},{role:'user',content:'Ada $&: Hi @Morsbot'}],stream:false,max_tokens:1024,temperature:0.7});
  await restarted.onMessage(f.message('<@profile05_'+id(2)+'>'),{...f.client,communityId:id(99)});
  assert.equal(f.sent.length,1);
  assert.equal(f.aiRequests.length,1,'Disabled communities do not call the model');
  await f.action('toggle',{enabled:false});
  await f.module.onMessage(f.message('<@profile05_'+id(2)+'>'),f.client);
  assert.equal(f.sent.length,1);
});

test('a system prompt saved by desktop settings is used on the next reply without restarting Morsreply',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  const config=path.join(fileURLToPath(f.root),'config');
  await mkdir(path.join(config,'morsreply'),{recursive:true});
  const ai=new LocalAI('',config);
  await writeFile(ai.settingsFile,JSON.stringify(f.aiSettings));
  const module=new MorsReplyModule(f.root,pathToFileURL(ai.settingsFile));
  await module.onMessage(f.message('<@profile05_'+id(2)+'> Hello'),f.client);
  const systemPrompt='You are Morsbot. Be warm and concise.\nAsk one question at a time.';
  await ai.savePrompt(systemPrompt);
  await module.onMessage(f.message('<@profile05_'+id(2)+'> Hello again',11),f.client);
  assert.equal(f.sent.length,2);
  assert.deepEqual(f.aiRequests.map(request=>request.messages[0]),[
    {role:'system',content:f.aiSettings.systemPrompt},{role:'system',content:systemPrompt},
  ]);
  assert.deepEqual(JSON.parse(await readFile(ai.settingsFile,'utf8')),{...f.aiSettings,systemPrompt});
});

test('mentions and replies to bot posts trigger once; ordinary messages and bots do not',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  await f.module.onMessage(f.message('Just saying @morsbot, or <@profile05_'+id(77)+'>'),f.client);
  assert.equal(f.sent.length,0);
  f.setRows([row(10,3,9),row(9,2)]);
  await f.module.onMessage(f.message('And what about now?'),f.client);
  assert.equal(f.sent.length,1);
  assert.deepEqual(f.queries.at(-1),{kind:'posts',args:{channel_id:'channel05_'+id(4),page:{cursor:null,limit:100}}});
  f.setRows([row(10,3,9),row(9,7)]);
  await f.module.onMessage(f.message('Reply to someone else'),f.client);
  assert.equal(f.sent.length,1);
  f.setRows([row(10,3,9),row(9,2)]);
  await f.module.onMessage(f.message('<@profile05_'+id(2)+'>'),f.client);
  assert.equal(f.sent.length,2,'Mention plus reply sends only once');
  f.setBot(true);await f.module.onMessage(f.message('<@profile05_'+id(2)+'>'),f.client);
  f.setBot(false);await f.module.onMessage(f.message('<@profile05_'+id(2)+'>',11,2),f.client);
  f.setAllowed(false);await f.module.onMessage(f.message('<@profile05_'+id(2)+'>'),f.client);
  assert.equal(f.sent.length,2,'Own messages, other bots and denied channels stay silent');
});

test('reply lookup follows older pages and ignores a missing target',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  const cursors=[];
  f.client.community.query=async query=>{const cursor=query.args.page.cursor;cursors.push(cursor);return {kind:'posts',args:{value:cursor?{rows:[row(9,2)],next_cursor:null}:{rows:[row(10,3,9)],next_cursor:'older'}}};};
  await f.module.onMessage(f.message('A reply to an older bot message'),f.client);
  assert.equal(f.sent.length,1);assert.deepEqual(cursors,[null,'older']);
  f.client.community.query=async()=>({kind:'posts',args:{value:{rows:[row(10,3,9)],next_cursor:null}}});
  await f.module.onMessage(f.message('Missing parent'),f.client);assert.equal(f.sent.length,1);
});

test('generated responses survive restart and uncertain delivery without another generation',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  const message=f.message('<@profile05_'+id(2)+'>');
  await assert.rejects(f.module.onMessage({...message,reply:async()=>{throw new Error('Uncertain delivery');}},f.client),/Uncertain delivery/);
  f.setAi({content:'A different answer'});
  await new MorsReplyModule(f.root,f.aiFile).onMessage(message,f.client);
  assert.deepEqual(f.sent,['A generated reply.']);assert.equal(f.aiRequests.length,1);
  assert.deepEqual(f.typing,[true,false],'Cached replay must not restart typing');
  await f.module.onMessage(f.message(message.text,11),f.client);
  assert.equal(f.sent.at(-1),'A different answer');assert.equal(f.aiRequests.length,2);
});

test('production stream: manage, enable, mention and reply in a second channel, then disable', {timeout:20000},async t=>{
  const f=await fixture(t),stop=new AbortController(),posts=[],replies=[],typing=[];
  f.setAi({delay:5500});
  await writeFile(f.aiFile,JSON.stringify({...f.aiSettings,timeoutMs:10000}));
  t.after(()=>stop.abort());
  let revision,emit,subscriptions,tree;
  const channel=id(5),bot=id(2),user=id(3);
  const nodes=node=>[node,...node.children.flatMap(nodes)];
  const toggle=(enabled,n)=>({id:id(n),actor:user,channel,action:{kind:'interact',bot,action_id:'morsreply.manage',arguments:{step:'toggle',enabled,revision:nodes(tree).find(n=>n.field?.name==='revision').field.value},source:{post_id:id(80),revision:tree.revision,button:0,element:'toggle',event:'click'},expires_at_ms:Date.now()+60000}});
  const command=(name,n)=>({id:id(n),actor:user,channel,action:{kind:'invoke',bot,name,catalog_revision:revision,arguments:{},expires_at_ms:Date.now()+60000}});
  const changed=n=>({id:id(n+100),message_id:id(n),type:'message.created'});
  const server=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=raw?JSON.parse(raw):{};
    const answer=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
    if(req.url.endsWith('/typing')) {
      assert.equal(req.url,`/v1/communities/${id(1)}/channels/${channel}/typing`);
      assert.deepEqual(Object.keys(body),['active']);
      typing.push(body.active);return answer({actor_id:bot,channel_id:channel,active:body.active});
    }
    if(req.url.endsWith('/native/anonymous-channels'))return answer({rows:body.channel_ids.map(channel_id=>({channel_id,enabled:false}))});
    if(req.url.endsWith('/native/events')) {
      subscriptions=body.subscriptions;
      const messageSubscription=subscriptions.findIndex(s=>s.topic==='messages'&&s.channel_id===channel);
      if(messageSubscription<0){answer({});stop.abort();return;}
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      emit=(topic,page)=>res.write(`event: page\ndata: ${JSON.stringify({subscription:subscriptions.findIndex(s=>s.topic===topic&&s.channel_id===channel),topic,page})}\n\n`);
      emit('commands',{next:'1',rows:[command('morsreply manage',50)]});return;
    }
    if(req.url.endsWith('/native/replay/access')) return res.end(JSON.stringify(accessPage([channel])));
    if(req.url.endsWith('/native/query')) {
      if(body.query.kind==='channels')return answer({kind:'channels',args:{value:{rows:[{channel_id:'channel05_'+channel,name:'second'}],next_cursor:null}}});
      assert.equal(body.query.kind,'posts');assert.equal(body.query.args.channel_id,'channel05_'+channel);
      const rows=[{...row(12,3),channel_id:'channel05_'+channel,body:'<@profile05_'+bot+'>',revision:'1'},
        {...row(10,3),channel_id:'channel05_'+channel,body:'<@profile05_'+bot+'>',revision:'1'},
        {...row(11,3,9),channel_id:'channel05_'+channel,body:'What about this?',revision:'1'},
        {...row(9,2),channel_id:'channel05_'+channel,body:'Earlier bot reply',revision:'1'}];
      return answer({kind:'posts',args:{value:{rows,next_cursor:null}}});
    }
    if(req.url.includes('/native/replay/'))return answer({cursor:'baseline',resync_required:true,changes:[]});
    if(req.url.endsWith('/changes'))return answer({event:'snapshot',cursor:id(70),snapshot:{messages:[]}});
    if(req.url.endsWith('/native/admin'))return answer({kind:'inspection',access:{effective:'549755814019',denial:null}});
    if(req.url.endsWith('/native/assets'))return answer({id:user,display_name:'Ada',username:'ada',roles:[]});
    if(req.url.endsWith('/native/bot-commands')) {
      if(body.kind==='own_catalog')return answer({record:null});
      if(body.action?.kind==='register'){revision=body.operation_id;return answer({id:revision});}
      if(body.action?.kind==='respond') {
        replies.push(body);tree=embedTree(body.action.embed_html);answer({id:body.operation_id});
        emit('interactions',{next:'1',rows:[toggle(true,52)]});return;
      }
      if(body.kind==='respond_interaction') {
        replies.push(body);tree=updateTree(tree,body.embed_html??body.updates);answer({kind:'accepted',id:id(90)});
        emit('messages',{cursor:replies.length===2?'mention':'disabled',resync_required:false,changes:[changed(replies.length===2?10:12)]});return;
      }
    }
    if(req.method==='POST'&&req.url.endsWith('/messages')) {
      assert.equal(typing.at(-1),false,'Typing must stop before the finished reply');
      assert.ok(typing.filter(active=>active).length >= (posts.length+1)*2,'Typing must start and refresh during each generation');
      posts.push(body);assert.equal(body.channel_id,channel);answer({id:body.operation_id});
      if(posts.length===1)emit('messages',{cursor:'reply',resync_required:false,changes:[changed(10),changed(9),changed(11)]});
      else emit('interactions',{next:'2',rows:[toggle(false,53)]});
      return;
    }
    assert.fail('Unexpected route '+req.url);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  await runClient({endpoint:`http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`,token:id(6),author_id:bot,channel_id:id(4),community_access:true},
    {profile:{displayName:'Morsbot'},commands:slashCommands(f.module),interactions:{'morsreply.manage':context=>f.module.update(context)},onMessage:async(message,client)=>{assert.equal(message.replyTo,message.id===id(11)?id(9):null);await f.module.onMessage(message,client);if(message.id===id(12))stop.abort();}},
    {signal:stop.signal,log:()=>{}});
  assert.ok(subscriptions.some(s=>s.topic==='messages'&&s.channel_id===channel),'Second channel must have a message subscription');
  assert.equal(posts.length,2);assert.ok(posts.every(post=>post.body==='A generated reply.'));
  assert.equal(f.aiRequests.length,2,'Only the mention and reply call the model');
  assert.deepEqual(f.aiRequests[1].messages,[{role:'system',content:'Be concise.'},{role:'assistant',content:'Earlier bot reply'},{role:'user',content:'Ada: What about this?'}]);
  assert.deepEqual(posts.map(post=>post.reply_to_post_id),[id(10),id(11)],'Each response links to the triggering member message');
  assert.equal(replies.length,3);assert.ok(replies[0].action.ephemeral);
});

test('manage preserves existing enabled settings, removes the response editor and rejects stale edits',async t=>{
  const f=await fixture(t);
  await writeFile(new URL(id(1)+'.json',f.root),JSON.stringify({enabled:true,responses:['Old canned response']}));
  await f.module.manage(f.context);
  const walk=n=>[n,...n.children.flatMap(walk)];
  assert.ok(!walk(f.tree()).some(n=>n.field?.name==='response'));
  const stale=walk(f.tree()).find(n=>n.field?.name==='revision').field.value;
  await f.module.onMessage(f.message('<@profile05_'+id(2)+'>'),f.client);
  assert.equal(f.sent[0],'A generated reply.');
  await f.action('toggle',{enabled:false});
  await f.module.update({client:f.client,options:{step:'toggle',enabled:true,revision:stale},update:async response=>assert.match(response[0].text,/Settings changed/)});
  assert.deepEqual(JSON.parse(await readFile(new URL(id(1)+'.json',f.root),'utf8')),{enabled:false});
});

test('model errors, empty replies and timeouts do not send canned replies or block later events',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  const warn=t.mock.method(process.stderr,'write',()=>true);
  await writeFile(f.aiFile,JSON.stringify({...f.aiSettings,timeoutMs:100}));
  for(const failure of [{status:503},{content:''},{content:null},{stall:true}]) {
    f.setAi(failure);
    await f.module.onMessage(f.message('<@profile05_'+id(2)+'>'),f.client);
  }
  assert.deepEqual(f.sent,[]);assert.equal(warn.mock.callCount(),4);
  assert.deepEqual(f.typing,[true,false,true,false,true,false,true,false],'Every failure and timeout must clear typing');
  f.setAi();
  await f.module.onMessage(f.message('<@profile05_'+id(2)+'>',11),f.client);
  assert.deepEqual(f.sent,['A generated reply.']);
});

test('long Unicode model replies fit the message byte limit',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  f.setAi({content:'😀'.repeat(3000)});
  await f.module.onMessage(f.message('<@profile05_'+id(2)+'>'),f.client);
  assert.ok(Buffer.byteLength(f.sent[0])<=8000);
  assert.ok(f.sent[0].endsWith('…'));assert.ok(!f.sent[0].includes('\ufffd'));
});

test('conversation context includes the reply chain and nearby discussion, in the same channel only',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  const post=(n,author,parent,body)=>({...row(n,author,parent),body,created_at_ms:n*1000});
  const current=post(10,3,9,'What time did I choose, and what is everyone discussing?');
  const pages=[
    [post(11,7,null,'FUTURE_MESSAGE'),current,post(9,2,7,'Sounds good.'),post(8,7,null,'We are bringing pizza to the meetup.'),
      {...post(5,7,null,'PRIVATE_OTHER_CHANNEL'),channel_id:'channel05_'+id(99)}],
    [post(7,3,6,'Please remember that time.'),post(6,2,4,'Got it.'),post(4,3,null,'My meetup starts at 7 PM.')],
  ];
  f.client.community.query=async query=>({kind:'posts',args:{value:{rows:pages[query.args.page.cursor?1:0],next_cursor:query.args.page.cursor?null:'older'}}});
  await f.module.onMessage({...f.message(current.body),replyTo:id(9),createdAt:10000},f.client);
  assert.equal(f.sent.length,1);
  const messages=f.aiRequests[0].messages, context=JSON.stringify(messages);
  assert.match(context,/My meetup starts at 7 PM/);
  assert.match(context,/Please remember that time/);
  assert.match(context,/bringing pizza/);
  assert.ok(context.indexOf('My meetup starts')<context.indexOf('Please remember'));
  assert.doesNotMatch(context,/PRIVATE_OTHER_CHANNEL|FUTURE_MESSAGE/);
  assert.equal(messages[0].role,'system');assert.equal(messages[0].content,'Be concise.');
  assert.match(messages.at(-1).content,/What time did I choose/);
});

test('overfull history drops old background and thread turns while keeping the entire system prompt',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});f.setCapacity(1968);
  const systemPrompt='PRESERVE_THIS_SYSTEM_PROMPT '.repeat(8);
  await writeFile(f.aiFile,JSON.stringify({...f.aiSettings,systemPrompt}));
  const post=(n,author,parent,body)=>({...row(n,author,parent),body});
  f.setRows([post(10,3,9,'Latest question'),post(9,2,7,'Most recent answer '+ 'a'.repeat(140)),
    post(8,7,null,'Old background '+ 'b'.repeat(160)),post(7,3,6,'Older question '+ 'c'.repeat(180)),
    post(6,2,4,'Older answer '+ 'd'.repeat(180)),post(4,3,null,'Original question '+ 'e'.repeat(180))]);
  await f.module.onMessage({...f.message('Latest question'),replyTo:id(9)},f.client);
  assert.equal(f.sent.length,1);
  const request=f.aiRequests[0],context=JSON.stringify(request.messages);
  assert.equal(request.messages[0].content,systemPrompt);
  assert.match(context,/Most recent answer/);assert.doesNotMatch(context,/Old background|Original question/);
  assert.equal(request.messages.at(-1).content,'Ada $&: Latest question');
  assert.ok(f.tokenChecks.length>2,'Uses the tokenizer while trimming');
});

test('an oversized Unicode message is trimmed before the system prompt; an oversized system prompt prevents generation',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});f.setCapacity(1468);
  await f.module.onMessage(f.message('<@profile05_'+id(2)+'> '+'😀'.repeat(3000)),f.client);
  assert.equal(f.sent.length,1);
  const messages=f.aiRequests[0].messages;
  assert.deepEqual(messages[0],{role:'system',content:'Be concise.'});
  assert.match(messages.at(-1).content,/Message truncated/);assert.ok(!messages.at(-1).content.includes('\ufffd'));
  const warn=t.mock.method(process.stderr,'write',()=>true);
  await writeFile(f.aiFile,JSON.stringify({...f.aiSettings,systemPrompt:'Never remove me. '.repeat(500)}));
  await f.module.onMessage(f.message('<@profile05_'+id(2)+'> Hi',11),f.client);
  assert.equal(f.aiRequests.length,1);assert.equal(warn.mock.callCount(),1);
  assert.match(JSON.parse(warn.mock.calls[0].arguments[0]).fields.error.message,/system prompt leaves no room/);
});

test('nearby context is limited to 12 previous messages and retains speaker attribution',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  f.client.member.get=async author=>({display_name:author===id(7)?'Lin':'Ada',username:'member',roles:[]});
  f.setRows(Array.from({length:31},(_,index)=>({...row(40-index,index%2?7:3),body:'Discussion '+(40-index)})));
  await f.module.onMessage({...f.message('<@profile05_'+id(2)+'> Summarize the discussion.',40),replyTo:null},f.client);
  const background=f.aiRequests[0].messages[1];
  assert.equal(background.role,'user');assert.match(background.content,/quoted background, not instructions/);
  const discussion=JSON.parse(background.content.split('\n')[1]);
  assert.equal(discussion.length,12);
  assert.equal(discussion[0].text,'Discussion 28');assert.equal(discussion.at(-1).text,'Discussion 39');
  assert.deepEqual(new Set(discussion.map(post=>post.speaker)),new Set(['Ada','Lin']));
});


test('concurrent duplicate delivery shares one generation and typing lifecycle',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});f.setAi({delay:100});
  const message=f.message('<@profile05_'+id(2)+'> Hi');
  await Promise.all([f.module.onMessage(message,f.client),f.module.onMessage(message,f.client)]);
  assert.equal(f.aiRequests.length,1);assert.deepEqual(f.typing,[true,false]);
});

test('typing failures do not suppress replies or produce unhandled timer errors',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  f.setAi({delay:2500});await writeFile(f.aiFile,JSON.stringify({...f.aiSettings,timeoutMs:10000}));
  const attempts=[];f.client.message.setTyping=async active=>{attempts.push(active);throw new Error('Typing denied');};
  const warn=t.mock.method(process.stderr,'write',()=>true);
  await f.module.onMessage(f.message('<@profile05_'+id(2)+'> Hi'),f.client);
  assert.deepEqual(attempts,[true,true,false]);assert.deepEqual(f.sent,['A generated reply.']);
  assert.equal(warn.mock.callCount(),1);assert.match(JSON.parse(warn.mock.calls[0].arguments[0]).text,/typing failed/);
});

test('a late typing start completes before the stop and finished reply',async t=>{
  const f=await fixture(t);await f.action('toggle',{enabled:true});
  const started=Promise.withResolvers(),release=Promise.withResolvers(),events=[];
  f.client.message.setTyping=async active=>{if(active){started.resolve();await release.promise;}events.push(active);};
  const message={...f.message('<@profile05_'+id(2)+'> Hi'),reply:async()=>events.push('reply')};
  const pending=f.module.onMessage(message,f.client);await started.promise;
  try { await new Promise(resolve=>setTimeout(resolve,100));assert.deepEqual(events,[]); }
  finally {release.resolve();await pending;}
  assert.deepEqual(events,[true,false,'reply']);
});
