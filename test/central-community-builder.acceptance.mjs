import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,readdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {newRequestId} from '@pulchra/standard-library';
import {permissionMask} from '@pulchra/standard-library/commands';
import {openCard} from '../desktop/central-cards.mjs';
import {joinedDesktop,availableCatalog,until} from './central-desktop-fixture.mjs';
import {cardDriver} from './central-command-driver.mjs';
import {fileURLToPath} from 'node:url';

test('Channels section creates channels under the current category permissions independently',async t=>{
  const {desktop,owner,scopeId,channel,catalog,review}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const client=owner.client, groupId='cg_'+newRequestId();
  const change=async change=>client.groups.change({scopeId,requestId:newRequestId(),
    revision:Number((await client.community.ownership(scopeId)).revision),change});
  await change({kind:'put',group:{id:groupId,name:'Support',description:'',position:0}});
  await change({kind:'overwrite',groupId,subject:{kind:'everyone'},allow:0,deny:2});
  const directory=path.join(desktop,'config','community-builder');
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({categories:{Support:{
    permissions:[{role:'everyone',allow:['sendMessages']}],
    channels:{help:{permissions:[{role:'everyone',allow:['viewChannels']}]}}}},roles:[],emojis:[]}));
  const driver=cardDriver(client,channel.scopeId,review,catalog);
  const card=await driver.command('community');
  const sync=()=>driver.press(card.scopeId,card.messages.messages[0].operationId,'channels');
  const result=await sync();
  assert.match(result,/1 created/);
  await client.message.sync(scopeId,{catchUp:true});
  const readChannels=async()=>(await client.channel.list({parentScopeId:scopeId,after:0})).channels;
  const created=await until(async()=>{
    const room=(await readChannels()).find(row=>row.scopeId!==channel.scopeId);
    if(!room || room.keyStatus==='pending_client_grant')return false;
    await client.message.sync(room.scopeId,{catchUp:true});
    return room;
  });
  const inCategory=async()=>(await readChannels()).filter(row=>row.groupId===groupId);
  assert.deepEqual((await inCategory()).map(row=>row.name),['help']);
  const policy=await client.channel.policy(created.scopeId);
  assert.equal(policy.categorySynced,true);
  assert.deepEqual(Object.values(policy.overwrites),[{allow:0,deny:2}]);
  assert.match(await sync(),/0 created/);
  assert.deepEqual((await inCategory()).map(row=>row.scopeId),[created.scopeId]);
});

test('Channels sync creates 52 channels and the worker still answers commands',async t=>{
  const {desktop,owner,channel,catalog,review,check}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const names=Array.from({length:52},(_,i)=>'room-'+(i+1));
  const directory=path.join(desktop,'config','community-builder');
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({categories:{Uncategorized:{channels:Object.fromEntries(names.map(name=>[name,{}]))}},roles:[],emojis:[]}));
  const driver=cardDriver(owner.client,channel.scopeId,review,catalog);
  const card=await driver.command('community');
  const finish=await driver.beginPress(card.scopeId,card.messages.messages[0].operationId,'channels');
  try {
    const result=await finish(1800);
    assert.match(result,/52 created/);
    const reply=await driver.command('morsbot ping');
    assert.match(reply.messages.messages[0].text,/Morsbot/i);
  } catch(error) {
    t.diagnostic(JSON.stringify((await check()).logs.slice(-8).map(row=>({text:row.text,code:row.fields.code}))));
    throw error;
  }
});

test('Roles section applies setup priority and repairs an existing reversed order',async t=>{
  const {desktop,owner,scopeId,channel,catalog,review}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const directory=path.join(desktop,'config','community-builder');
  const setup=JSON.parse(await readFile(new URL('../modules/community-builder/setup.json',import.meta.url),'utf8'));
  const roles=setup.roles.map(({imageURL,...role})=>role),names=roles.map(role=>role.name);
  assert.equal(names.length,34);
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({categories:{},roles,emojis:[]}));
  const driver=cardDriver(owner.client,channel.scopeId,review,catalog);
  const card=await driver.command('community');
  const sync=async()=>{
    const finish=await driver.beginPress(card.scopeId,card.messages.messages[0].operationId,'roles');
    const result=await finish(600);
    const texts=node=>[node.text??'',...(node.children??[]).flatMap(texts)];
    assert.doesNotMatch(texts(JSON.parse(result)).join('\n'),/Stopped\./);
  };
  const read=async()=>{
    await until(async()=>!(await owner.client.message.sync(scopeId,{catchUp:true})).hasMore,600);
    return owner.client.roles.list(scopeId);
  };
  const ordered=page=>Object.entries(page.roles).filter(([,row])=>names.includes(row.name)).sort((a,b)=>b[1].position-a[1].position);
  await sync();
  const first=await read();
  assert.deepEqual(ordered(first).map(([,row])=>row.name),names);
  await owner.client.roles.change({scopeId,requestId:newRequestId(),revision:Number(first.revision),
    change:{kind:'reorder',roles:ordered(first).map(([roleId,row])=>({roleId,roleRevision:row.revision}))}});
  assert.deepEqual(ordered(await read()).map(([,row])=>row.name),[...names].reverse());
  await sync();
  const repaired=await read();
  assert.deepEqual(ordered(repaired).map(([,row])=>row.name),names);
  await sync();
  assert.deepEqual(ordered(await read()),ordered(repaired));
  t.diagnostic('All 34 setup roles created, reordered, repaired after reversal, and unchanged on repeat sync.');
});

test('Community roles exceed the former creation, reorder and assignment count caps',async t=>{
  const {desktop,owner,scopeId,channel,catalog,review}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const read=async()=>{
    await until(async()=>!(await owner.client.message.sync(scopeId,{catchUp:true})).hasMore,600);
    return owner.client.roles.list(scopeId);
  };
  // Exercise both sides of the former community/reorder cap with real host and server requests.
  let revision=Number((await read()).revision);
  const alphabet='abcdefghijklmnopqrstuvwxyz234567';
  for(let i=0;i<257;i++){
    const roleId='role_'+'a'.repeat(48)+alphabet[(i>>10)&31]+alphabet[(i>>5)&31]+alphabet[i&31]+'a';
    const saved=await owner.client.roles.change({scopeId,requestId:newRequestId(),revision,
      change:{kind:'put',roleId,roleRevision:0,position:i+1,permissions:1,name:'Additional role '+i}});
    revision=Number(saved.revision);
  }
  const expanded=await read();
  const custom=Object.entries(expanded.roles).filter(([id])=>id.startsWith('role_')).sort((a,b)=>b[1].position-a[1].position);
  assert.equal(custom.length,257);
  const directory=path.join(desktop,'config','community-builder');
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({roles:Array.from({length:257},(_,i)=>({name:'Additional role '+i}))}));
  const driver=cardDriver(owner.client,channel.scopeId,review,catalog);
  const card=await driver.command('community');
  const finish=await driver.beginPress(card.scopeId,card.messages.messages[0].operationId,'roles');
  assert.doesNotMatch(await finish(1800),/Stopped\./);
  const reordered=await read();
  assert.deepEqual(Object.entries(reordered.roles).filter(([id])=>id.startsWith('role_')).sort((a,b)=>a[1].position-b[1].position).map(([id])=>id),custom.map(([id])=>id));
  const identityId=(await owner.client.server.session()).identityId;
  revision=Number(reordered.revision);
  for(const [roleId] of custom.slice(0,33)){
    const saved=await owner.client.roles.change({scopeId,requestId:newRequestId(),revision,
      change:{kind:'assign',roleId,roleRevision:reordered.roles[roleId].revision,identityId}});
    revision=Number(saved.revision);
  }
  assert.equal(Object.values((await read()).roles).filter(row=>row.members.includes(identityId)).length,33);
  t.diagnostic('Created and reordered 257 custom roles and assigned 33 roles to one member.');
});

test('Community section Sync applies all five branding fields with the bundled images',async t=>{
  const {desktop,owner,scopeId,channel,catalog,review,check}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const directory=path.join(desktop,'config','community-builder');
  await mkdir(directory,{recursive:true});
  const asset=name=>fileURLToPath(new URL('../assets/community-builder/'+name,import.meta.url));
  const community={name:'Builder branding',description:'Updated description',themeColor:'#ea3434',
    imageURL:asset('blind woman.jpg'),backgroundImageURL:asset('banner.jpg')};
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({community,categories:{},roles:[],emojis:[]}));
  const driver=cardDriver(owner.client,channel.scopeId,review,catalog);
  const card=await driver.command('community');
  const sync=()=>driver.press(card.scopeId,card.messages.messages[0].operationId,'community');
  const controller=new AbortController();
  t.after(()=>controller.abort());
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(45_000)]);
  const changes=owner.client.notification.scopeChanges({signal})[Symbol.asyncIterator]();
  assert.equal((await changes.next()).value,null);
  const observed=(async()=>{
    for await(const scopes of changes){
      if(scopes!==null && scopes.includes(scopeId)){
        const appearance=await owner.client.community.appearance(scopeId);
        if(appearance.details.name===community.name && appearance.details.bannerFileId)return appearance;
      }
    }
    throw Error('Community appearance change stream ended before the branding was visible');
  })();
  const [response,saved]=await Promise.all([sync(),observed]);
  controller.abort();
  assert.doesNotMatch(response,/Stopped\./);
  for(const key of ['name','description','themeColor'])assert.equal(saved.details[key],community[key]);
  for(const key of ['avatarFileId','bannerFileId'])assert.match(saved.details[key],/^blob_/);
  assert.doesNotMatch(await sync(),/Stopped\./);
  const updates=(await check()).logs.filter(row=>row.fields.kind==='profile' && row.fields.event==='community_builder_change');
  assert.equal(updates.length,1,'Repeating a matching sync does not log a second change');
  assert.equal(updates[0].communityId,scopeId);
  assert.deepEqual(updates[0].fields.changed.sort(),['banner','description','icon','name','theme color']);
  await owner.client.message.sync(scopeId,{catchUp:true});
  assert.equal((await owner.client.community.appearance(scopeId)).brandingRevision,saved.brandingRevision);
});

test('Emojis section syncs the bundled reaction set including animated 67',async t=>{
  const {desktop,owner,scopeId,channel,catalog,review,check}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const directory=path.join(desktop,'config','community-builder');
  const assets=fileURLToPath(new URL('../assets/community-builder/reactions',import.meta.url));
  const emojis=(await readdir(assets)).sort().map(file=>({name:path.parse(file).name,imageURL:path.join(assets,file)}));
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({categories:{},roles:[],emojis}));
  const driver=cardDriver(owner.client,channel.scopeId,review,catalog);
  const card=await driver.command('community');
  const before=(await check()).metrics.events;
  const finish=await driver.beginPress(card.scopeId,card.messages.messages[0].operationId,'emojis');
  const response=await finish(600);
  const page=await owner.client.emojis.read(scopeId,'');
  assert.deepEqual(page.items.map(item=>item.name).sort(),emojis.map(item=>item.name).sort(),response.match(/Stopped[^"]+/)?.[0]);
  const state=await check();
  assert.equal(state.metrics.events-before,1,'One incoming button interaction for the whole sync');
  const synced=state.logs.filter(row=>row.fields.event==='emoji_synced' && row.communityId===scopeId);
  assert.deepEqual(synced.map(row=>row.text).sort(),emojis.map(item=>'Synced emoji :'+item.name+':').sort());
  const animated=page.items.find(item=>item.name==='67');
  for(const id of [animated.imageId,animated.stillId]){
    assert.ok((await owner.client.file.download(id)).availableLocally);
    const piece=await owner.client.file.contentPiece(id,0);
    const bytes=Buffer.from(piece.contentBase64,'base64');
    if(id===animated.imageId){
      assert.equal(piece.mimeType,'image/apng');
      const animation=bytes.indexOf('acTL');
      assert.ok(animation>=4);
      assert.equal(bytes.readUInt32BE(animation+4),12);
    }else{
      assert.equal(piece.mimeType,'image/webp');
      assert.equal(bytes.toString('ascii',8,12),'WEBP');
    }
  }
});

test('community builder applies the operator setup and converges on repeated sync',async t=>{
  const {desktop,owner,scopeId,channel,catalog,review,click,addMember,check}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const command=catalog.commands.find(c=>c.name==='community');
  assert.ok(command,'Missing /community in the signed catalog');
  const directory=path.join(desktop,'config','community-builder');
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'icon.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZaUAAAAASUVORK5CYII=','base64'));
  const clip=Buffer.alloc(44+9600);
  clip.write('RIFF');clip.writeUInt32LE(clip.length-8,4);clip.write('WAVEfmt ',8);
  clip.writeUInt32LE(16,16);clip.writeUInt16LE(1,20);clip.writeUInt16LE(1,22);clip.writeUInt32LE(48000,24);
  clip.writeUInt32LE(96000,28);clip.writeUInt16LE(2,32);clip.writeUInt16LE(16,34);clip.write('data',36);clip.writeUInt32LE(9600,40);
  await writeFile(path.join(directory,'chime.wav'),clip);
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({categories:{Support:{permissions:[{role:'Helpers',deny:['sendMessages']}],channels:{help:{description:'Ask here',permissions:[{role:'Helpers',deny:['sendMessages']}]}}}},rulesAndTerms:['Be kind.'],community:{description:'Builder description',themeColor:'#345678'},
    moderation:{defaultPunishments:[{name:'Reminder',enabled:true,action:{kind:'warning'}}],reportTypes:[{name:'Disruption',enabled:true,targets:['post'],defaultPunishment:'Reminder'}]},
    roles:[{name:'Helpers',description:'Answers questions'}],soundbites:[{name:'chime',audioURL:'chime.wav',imageURL:'icon.png'}],emojis:[{name:'thanks',imageURL:'icon.png'}]}));
  const client=owner.client;
  const revision=async()=>{await client.message.sync(scopeId,{catchUp:true});return Number((await client.community.ownership(scopeId)).revision);};
  const builderPermissions=BigInt(permissionMask(['manageChannels','manageDiscoverability','manageCommunityProfile','manageChannelOverrides','manageRoles','shareMedia','manageOffences','managePunishmentDefaults']));
  assert.equal(BigInt(review.botPermissions)&builderPermissions,builderPermissions,'admission must request the permissions used by Sync all');
  const call=async invocation=>{
    const requestId=newRequestId();
    await client.bot.call({requestId,sourceScopeId:channel.scopeId,botIdentity:review.identityId,entities:[],invocation});
    return requestId;
  };
  await client.punishmentTemplates.read(scopeId);
  const first=await call({kind:'command',commandId:command.commandId,arguments:'{}'});
  const opened=await until(async()=>{const r=await client.bot.status(first);return r.reply?.controls?.length&&r;});
  const operationId=opened.messages.messages[0].operationId;
  let helpId;
  for(let i=0;i<2;i++){
    await client.message.sync(opened.scopeId,{catchUp:true});
    const {message}=await client.message.get(opened.scopeId,operationId);
    const card=openCard(message.text),index=card.buttons.findIndex(b=>b.arguments.section==='all');
    assert.notEqual(index,-1,JSON.stringify(card.tree).slice(-1500));
    await until(async()=>{const r=await client.bot.replyState({scopeId:opened.scopeId,operationId});return r.objectRevision===message.objectRevision && r.controls?.length;});
    const request=await call({kind:'interaction',scopeId:opened.scopeId,operationId,objectRevision:Number(message.objectRevision),
      actionId:card.buttons[index].actionId,values:{card_button:index}});
    await until(async()=>(await client.bot.status(request)).updatedSource,120).catch(async error=>{
      const status=await client.bot.status(request);
      throw Error('Sync '+(i+1)+' did not update: '+JSON.stringify({reply:status.messages?.messages?.map(m=>m.text?.slice(0,500)),logs:(await check()).logs.slice(-5).map(l=>l.text)}),{cause:error});
    });
    await client.message.sync(scopeId,{catchUp:true});
    const groups=(await client.groups.read(scopeId,'')).items.filter(g=>g.name==='Support');
    const edited=(await client.message.get(opened.scopeId,operationId)).message;
    const nodes=n=>[n,...n.children.flatMap(nodes)];
    const debug=nodes(openCard(edited.text).tree).filter(n=>n.tag==='text').map(n=>n.text).join(' ');
    assert.equal(groups.length,1,debug);
    assert.doesNotMatch(debug,/Stopped\./);
    assert.equal((await client.community.appearance(scopeId)).details.description,'Builder description');
    assert.ok(Object.values((await client.roles.list(scopeId)).roles).some(r=>r.name==='Helpers'));
    const preset=(await client.punishmentTemplates.read(scopeId)).items.find(item=>item.name==='Reminder');
    assert.ok(preset,debug);
    const offence=(await client.offences.read(scopeId)).items.find(item=>item.name==='Disruption');
    assert.equal(offence?.defaultTemplate?.id,preset.id,debug);
    assert.ok((await client.emojis.read(scopeId,'')).items.some(e=>e.name==='thanks'));
    let listed=(await client.channel.list({parentScopeId:scopeId,after:0})).channels;
    const help=await until(async()=>{
      const rooms=(await client.channel.list({parentScopeId:scopeId,after:0})).channels;
      const room=rooms.find(c=>c.scopeId!==channel.scopeId);
      if(!room || room.keyStatus==='pending_client_grant')return false;
      await client.message.sync(room.scopeId,{catchUp:true});
      return room;
    });
    helpId=help.scopeId;
    listed=(await client.channel.list({parentScopeId:scopeId,after:0})).channels;
    const channels=listed.filter(c=>c.groupId===groups[0].id);
    assert.equal(channels.length,1,debug);
    assert.equal(channels[0].name,'help');
    assert.equal(channels[0].description,'Ask here');
    const overrides=await client.channel.policy(channels[0].scopeId);
    assert.ok(Object.values(overrides.overwrites).some(rule=>rule.deny===Number(permissionMask(['sendMessages']))));
    assert.equal(overrides.categorySynced,false,'a configured channel exception detaches the whole policy');
    if(i===1)assert.match(debug,/0 created/);
    assert.equal((await client.rules.read(scopeId)).markdown,'Be kind.',debug);
  }
  const changes=(await check()).logs.filter(row=>row.fields.event==='community_builder_change' && row.communityId===scopeId);
  for (const text of ['Updated community description, theme color','Published Rules & Terms','Created role Helpers',
    'Created category Support','Created channel help','Set permissions for Helpers on category Support',
    'Set permissions for Helpers on channel help','Added soundbite chime','Created moderation setting default:Reminder',
    'Created moderation setting offence:Disruption']) {
    assert.equal(changes.filter(row=>row.text===text && row.command==='community').length,1,text);
  }
  t.diagnostic('Repeated /community sync retained the configured category rule and independent channel override.');
  await click('Stop bot');
  await until(async()=>(await check()).phase==='Stopped');
  const member=await addMember('categorymember');
  const {items}=await client.groups.read(scopeId);
  const groupId=items.find(g=>g.name==='Support').id;
  const everyone={kind:'everyone'};
  const clips=await client.soundbites.read(scopeId);
  assert.deepEqual(clips.items.map(item=>item.name),['chime']);
  const chime=clips.items[0];
  assert.match(chime.imageId,/^blob_/);
  await until(async()=>(await client.file.download(chime.imageId)).availableLocally);
  const picture=await client.file.content(chime.imageId);
  assert.equal(picture.mimeType,'image/webp');
  assert.equal(Buffer.from(picture.contentBase64,'base64').toString('ascii',8,12),'WEBP');
  await until(async()=>(await client.file.download(chime.audioId)).availableLocally);
  const downloaded=await client.file.content(chime.audioId);
  assert.deepEqual(Buffer.from(downloaded.contentBase64,'base64'),clip);
  const changeCategory=async deny=>client.groups.change({scopeId,requestId:newRequestId(),revision:await revision(),
    change:{kind:'overwrite',groupId,subject:everyone,allow:0,deny}});
  const visible=async channelId=>{
    let after=0;
    for(;;){
      const page=await member.client.channel.list({parentScopeId:scopeId,after});
      if(page.channels.some(c=>c.scopeId===channelId))return true;
      if(!page.hasMore)return false;
      assert.ok(page.next>after);after=page.next;
    }
  };
  await changeCategory(1);
  const future=await client.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:await revision(),name:'Future staff channel',private:false,groupId});
  assert.equal((await client.channel.policy(future.scopeId)).categorySynced,true);
  await assert.rejects(member.client.channel.capabilities(future.scopeId),error=>error.status===403);
  assert.equal(await visible(future.scopeId),false);
  let after='';
  for(;;){
    const keyWork=await client.history.work({scopeId:future.scopeId,after});
    assert.ok(!keyWork.work.some(job=>job.identityId===member.identity.identityId),'denied member must not be offered the Staff channel key');
    if(!keyWork.hasMore)break;
    assert.ok(keyWork.next && keyWork.next!==after);after=keyWork.next;
  }
  assert.equal(await visible(helpId),true,'channel exception survives category update');
  await changeCategory(0);
  assert.ok((await member.client.channel.capabilities(future.scopeId)).permissions&1);
  await client.message.sync(helpId,{catchUp:true});
  const placement=await client.channel.postingMode(helpId);
  await client.channel.setPlacement({requestId:newRequestId(),scopeId:helpId,revision:Number(placement.scopeRevision),groupId,position:0,syncPermissions:true,communityRevision:await revision()});
  assert.equal((await client.channel.policy(helpId)).categorySynced,true);
  await changeCategory(1);
  assert.equal(await visible(helpId),false);
  const second='cg_'+'c'.repeat(32);
  await client.groups.change({scopeId,requestId:newRequestId(),revision:await revision(),change:{kind:'put',group:{id:second,name:'Open',description:'',position:1}}});
  const move=async (sync=false)=>{
    await client.message.sync(future.scopeId,{catchUp:true});
    const current=await client.channel.postingMode(future.scopeId);
    await client.channel.setPlacement({requestId:newRequestId(),scopeId:future.scopeId,revision:Number(current.scopeRevision),groupId:second,position:0,...(sync?{syncPermissions:true,communityRevision:await revision()}:{})});
  };
  await move();
  assert.equal((await client.channel.policy(future.scopeId)).categorySynced,false);
  assert.equal(await visible(future.scopeId),false,'moving keeps the restricted policy by default');
  await move(true);
  assert.equal(await visible(future.scopeId),true,'explicitly adopting the open category grants visibility');
});


test('Permissions sync grants lower roles after denying Everyone sendMessages on Announcements',async t=>{
  const {desktop,owner,scopeId,channel,catalog,review}=await joinedDesktop(t,{beforeCatalog:availableCatalog});
  const directory=path.join(desktop,'config','community-builder');
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'setup.json'),JSON.stringify({categories:{Uncategorized:{channels:{Announcements:{permissions:[
    {role:'everyone',deny:['sendMessages']},{role:'Moderator',allow:['sendMessages']},{role:'Admin',allow:['sendMessages']}
  ]}}}},roles:[{name:'Admin'},{name:'Moderator'}],emojis:[]}));
  const room=await owner.client.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number((await owner.client.community.ownership(scopeId)).revision),name:'Announcements',description:'',private:false,nsfw:false,anonymous:false});
  const driver=cardDriver(owner.client,channel.scopeId,review,catalog);
  const card=await driver.command('community');
  const sync=section=>driver.press(card.scopeId,card.messages.messages[0].operationId,section);
  assert.doesNotMatch(await sync('roles'),/Stopped\./);
  const result=await sync('permissions');
  assert.doesNotMatch(result,/Stopped\.|Permission denied/);
  await owner.client.message.sync(scopeId,{catchUp:true});
  await owner.client.message.sync(room.scopeId,{catchUp:true});
  const rules=Object.entries((await owner.client.channel.policy(room.scopeId)).overwrites);
  assert.ok(rules.some(([key,value])=>key.startsWith('0:')&&value.deny===2));
  assert.equal(rules.filter(([key,value])=>key.startsWith('1:')&&value.allow===2).length,2);
  assert.doesNotMatch(await sync('permissions'),/Stopped\.|Permission denied/);
  const groupId='cg_'+newRequestId(),client=owner.client;
  const revision=async()=>Number((await client.community.ownership(scopeId)).revision);
  await client.groups.change({scopeId,requestId:newRequestId(),revision:await revision(),change:{kind:'put',group:{id:groupId,name:'Announcements category',description:'',position:0}}});
  const mode=await client.channel.postingMode(room.scopeId);
  await client.channel.setPlacement({scopeId:room.scopeId,requestId:newRequestId(),revision:Number(mode.scopeRevision),groupId,position:0,syncPermissions:true,communityRevision:await revision()});
  const categoryConfig=permissions=>({categories:{'Announcements category':{permissions,channels:{}}},roles:[],emojis:[]});
  const categorySync=async permissions=>{
    await writeFile(path.join(directory,'setup.json'),JSON.stringify(categoryConfig(permissions)));
    const next=await driver.command('community');
    return driver.press(next.scopeId,next.messages.messages[0].operationId,'permissions');
  };
  const categoryRules=[{role:'everyone',deny:['sendMessages']},{role:'Moderator',allow:['sendMessages']},{role:'Admin',allow:['sendMessages']}];
  assert.doesNotMatch(await categorySync(categoryRules),/Stopped\.|Permission denied/);
  const inherited=(await client.channel.policy(room.scopeId)).overwrites;
  assert.equal(Object.values(inherited).filter(value=>value.allow===2).length,2);
  // Local denials do not erase approved delegation, but unapproved powers stay denied.
  assert.match(await categorySync([{role:'Moderator',allow:['useSoundboard']}]),/Permission denied/);
  assert.deepEqual((await client.channel.policy(room.scopeId)).overwrites,inherited);
  await client.groups.change({scopeId,requestId:newRequestId(),revision:await revision(),change:{kind:'overwrite',groupId,subject:{kind:'everyone'},allow:0,deny:3}});
  assert.match(await categorySync([{role:'Moderator',allow:['sendMessages','shareMedia']}]),/Permission denied/);
});
