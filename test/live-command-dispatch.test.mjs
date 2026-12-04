import test from 'node:test';
import assert from 'node:assert/strict';
import {commandCatalog,dispatchPrivateCommand,publishInitialCatalog} from '../desktop/central-commands.mjs';
import {LeaderboardModule} from '../.build/modules/leaderboard.js';
import {enableCentralCards} from '../.build/modules/shared/render-card.js';
import {testDirectory} from '../../pulchra-app/acceptance/test-workspace.mjs';
import {pathToFileURL} from 'node:url';
import path from 'node:path';

const id=(prefix,letter)=>prefix+letter.repeat(51)+'a';
const root=id('scope_','a'), bot=id('pid_','b'), member=id('pid_','c'), device=id('pdev_','d');
const installation={botIdentity:bot,installationId:id('install_','e'),revision:4,keyEpoch:1};

test('leaderboard posts one card and returns a silent correlated receipt, including retries',async t=>{
  enableCentralCards();
  const channel=id('scope_','c'),writes=[];
  const directory=await testDirectory(t,'leaderboard-reply-');
  const source={leaderboardEntries:async()=>({entries:[]})};
  const module=new LeaderboardModule(pathToFileURL(directory+path.sep),{levels:source,daily_streaks:source,starboard:source,top_yappers:source});
  const client={
    channel:{list:async()=>({channels:[{scopeId:channel,keyStatus:'available',permissions:131}],hasMore:false})},
    bot:{replyAction:async()=>({})},
    message:{send:async input=>{writes.push(input);return {status:'accepted',operationId:Buffer.alloc(32,7).toString('base64')};}}
  };
  const cmd={name:'leaderboard',description:'Rankings',execute:ctx=>module.show(ctx)};
  const call={kind:'command',scopeId:id('scope_','g'),sourceScopeId:channel,botIdentity:bot,callerIdentity:member,
    arguments:'{}',commandId:commandCatalog([cmd])[0].commandId};
  await dispatchPrivateCommand(client,call,[cmd],{root:id('scope_','d')});
  assert.equal(writes.filter(row=>row.scopeId===channel).length,1);
  const receipt=writes.find(row=>row.scopeId===call.scopeId);
  assert.ok(receipt.text.startsWith('pulchra.bot-public-reply.v1\n'));
  assert.equal(JSON.parse(receipt.text.split('\n')[1]).scopeId,channel);
  assert.ok(writes.every(row=>row.text!=='Published.'));
  await dispatchPrivateCommand(client,call,[cmd],{root:id('scope_','d')});
  assert.deepEqual(writes.slice(2),writes.slice(0,2),'Retries reuse both operation identities');
});

test('community menus update once per definition or epoch and private offers stay addressed',async()=>{
  const first={name:'first',description:'First',execute(){}}, second={name:'second',description:'Second',execute(){}};
  let existing={status:'available',commands:commandCatalog([first]),catalogRevision:'1',communityKeyEpoch:'1'};
  const writes=[],published=[];
  const client={
    bot:{openCatalog:async()=>existing,inspect:async()=>installation,catalog:async input=>{
      writes.push(input);existing={status:'available',commands:input.commands,communityKeyEpoch:String(input.keyEpoch),catalogRevision:String(input.catalogRevision+1)};
    }},
    community:{members:async()=>({items:[{identityId:member,state:'active',profile:{keyBindingVerified:true,deviceId:device}}]})},
    prekey:{publish:async input=>published.push(input)}
  };
  assert.equal(await publishInitialCatalog(client,root,installation,[first]),'available');
  assert.equal(await publishInitialCatalog(client,root,installation,[second]),'available');
  assert.equal(await publishInitialCatalog(client,root,installation,[second]),'available');
  assert.deepEqual(writes.map(w=>[w.catalogRevision,w.commands.map(c=>c.name)]),[[1,['second']]]);
  assert.equal(await publishInitialCatalog(client,root,installation,[second],undefined,{resuming:true}),'available');
  assert.equal(published.at(-1).senderDevice,device);
  assert.deepEqual(writes[0].recipients,[]);
  assert.equal(writes[0].communityReadable,true);
  assert.equal(published.length,1);
  await publishInitialCatalog(client,root,{...installation,keyEpoch:2},[second]);
  assert.deepEqual(writes.map(w=>w.keyEpoch),[1,2]);
});

test('the worker rejects removed commands and retries the same private reply identity',async()=>{
  const replies=[];
  const client={message:{send:async input=>replies.push(input)}};
  const cmd={name:'second',description:'Second',execute:ctx=>ctx.replyPrivate('done')};
  const call={kind:'command',scopeId:id('scope_','g'),sourceScopeId:root,botIdentity:bot,callerIdentity:member,
    arguments:'{}',commandId:commandCatalog([cmd])[0].commandId};
  await dispatchPrivateCommand(client,call,[],{root});
  assert.equal(replies.pop().text,'This command is no longer available.');
  const active={...call,scopeId:id('scope_','h')};
  await dispatchPrivateCommand(client,active,[cmd],{root});
  await dispatchPrivateCommand(client,active,[cmd],{root});
  assert.deepEqual(replies[0],replies[1]);
  assert.equal(replies[0].text,'done');
});
