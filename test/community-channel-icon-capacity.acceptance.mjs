import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop,availableCatalog,untilRead} from './central-desktop-fixture.mjs';
import {cardDriver} from './central-command-driver.mjs';

test('community files exceed the old account limits and channel sync publishes both animated icon files',async t=>{
  const {desktop,owner,scopeId,channel,catalog,review}=await joinedDesktop(t,{
    beforeCatalog:availableCatalog,blobQuotaBytes:1024*1024,
    serverArtifact:{path:process.env.PULCHRA_SERVER_BINARY,sha256:process.env.PULCHRA_TEST_SERVER_SHA256}
  });
  const client=owner.client;
  for(let i=0;i<129;i++){
    const file=await client.file.create({requestId:newRequestId(),scopeId:channel.scopeId,filename:'fixture.txt',
      mimeType:'text/plain',contentBase64:Buffer.alloc(16384,i).toString('base64')});
    const reservation=await client.file.upload(file.fileId);
    assert.equal(reservation.status,'uploading','reservation '+(i+1));
  }
  const directory=path.join(desktop,'config','community-builder');
  await mkdir(directory,{recursive:true});
  await copyFile(new URL('../assets/community-builder/beer.gif',import.meta.url),path.join(directory,'animated.gif'));
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({categories:{Uncategorized:{channels:{
    Alcohol:{imageURL:'animated.gif'}
  }}},roles:[],emojis:[]}));
  const driver=cardDriver(client,channel.scopeId,review,catalog);
  const card=await driver.command('community');
  const finish=await driver.beginPress(card.scopeId,card.messages.messages[0].operationId,'channels');
  const result=await finish(360);
  assert.match(result,/1 created/);
  const room=await untilRead(async()=>{
    await client.message.sync(scopeId,{catchUp:true});
    const list=(await client.channel.list({parentScopeId:scopeId,after:0})).channels;
    const candidate=list.find(c=>c.scopeId!==channel.scopeId);
    if(!candidate || candidate.keyStatus==='pending_client_grant')return false;
    await client.message.sync(candidate.scopeId,{catchUp:true});
    return candidate.name==='Alcohol' && candidate.iconFileId && candidate.iconStillFileId && candidate;
  });
  assert.notEqual(room.iconFileId,room.iconStillFileId);
});

test('Channels sync publishes the animated Anon Vent icon in an anonymous-only channel',async t=>{
  let aliasRegistrations=0;
  const {desktop,owner,scopeId,channel,catalog,review}=await joinedDesktop(t,{
    beforeCatalog:availableCatalog,blobQuotaBytes:1024*1024,
    observeRequest(method,url){if(method==='POST' && url==='/v1/anonymous-identities')aliasRegistrations++;},
    serverArtifact:{path:process.env.PULCHRA_SERVER_BINARY,sha256:process.env.PULCHRA_TEST_SERVER_SHA256}
  });
  const client=owner.client;
  const directory=path.join(desktop,'config','community-builder');
  await mkdir(directory,{recursive:true});
  await copyFile(new URL('../assets/community-builder/anon.gif',import.meta.url),path.join(directory,'anon.gif'));
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({categories:{Uncategorized:{channels:{
    'Anon Vent':{anon:true,imageURL:'anon.gif'}
  }}},roles:[],emojis:[]}));
  const driver=cardDriver(client,channel.scopeId,review,catalog);
  const card=await driver.command('community');
  const finish=await driver.beginPress(card.scopeId,card.messages.messages[0].operationId,'channels');
  const result=await finish(360);
  assert.ok(result.includes('1 created'),result.match(/Stopped\.[^"\n]*/)?.[0]??'Sync failed');
  const room=await untilRead(async()=>{
    await client.message.sync(scopeId,{catchUp:true});
    const list=(await client.channel.list({parentScopeId:scopeId,after:0})).channels;
    const candidate=list.find(c=>c.scopeId!==channel.scopeId);
    if(!candidate || candidate.keyStatus==='pending_client_grant')return false;
    await client.message.sync(candidate.scopeId,{catchUp:true});
    return candidate.name==='Anon Vent' && candidate.iconFileId && candidate.iconStillFileId && candidate;
  });
  assert.notEqual(room.iconFileId,room.iconStillFileId);
  assert.equal((await client.channel.postingMode(room.scopeId)).anonymousOnly,true);
  assert.equal(aliasRegistrations,0,'channel administration uses the bot identity');
  for(const [id,type] of [[room.iconFileId,'image/apng'],[room.iconStillFileId,'image/webp']]){
    await client.file.download(id);
    const image=await client.file.content(id);
    assert.equal(image.mimeType,type);
    assert.ok(image.contentBase64.length>0);
  }
  const repeated=await driver.press(card.scopeId,card.messages.messages[0].operationId,'channels');
  assert.ok(repeated.includes('1 unchanged'),repeated.match(/Stopped\.[^"\n]*/)?.[0]??'Unexpected repeat sync');
  await assert.rejects(client.message.anonymous({requestId:newRequestId(),scopeId:room.scopeId,
    text:'An administrative file cannot be an anonymous attachment',attachments:[room.iconFileId]}),e=>e.status===403);
});
