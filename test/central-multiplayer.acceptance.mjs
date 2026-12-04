import test from 'node:test';
import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {permissionMask} from '@pulchra/standard-library/commands';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {joinedDesktopWithPlayer,availableCatalog,until} from './central-desktop-fixture.mjs';
import {cardDriver} from './central-command-driver.mjs';
import {openCard} from '../desktop/central-cards.mjs';

test('two members finish a public game and a member adds and removes their picker role',async t=>{
  const {desktop,owner,channel,scopeId:root,review,catalog,player}=await joinedDesktopWithPlayer(t);
  const client=owner.client,scopeId=channel.scopeId;
  await player.client.message.sync(root,{catchUp:true});
  // Opening the channel list accepts the public channel's community-wrapped
  // key through the same host path used by the application.
  await until(async()=>{
    const page=await player.client.channel.list({parentScopeId:root,after:0});
    return page.channels.some(channel=>channel.scopeId===scopeId && channel.keyStatus==='available');
  });
  const playerCatalog=await availableCatalog(player.client,scopeId,review);
  assert.equal(playerCatalog?.status,'available');
  const row=(await client.channel.list({parentScopeId:root,after:0})).channels.find(c=>c.scopeId===scopeId);
  await client.channel.access({scopeId,revision:Number(row.revision),requestId:newRequestId(),subject:{kind:'member',identityId:review.identityId},allow:128,deny:0});
  const x=cardDriver(client,scopeId,review,catalog),o=cardDriver(player.client,scopeId,review,playerCatalog);
  const setup=await x.command('games');
  assert.match(await x.press(setup.scopeId,setup.messages.messages[0].operationId,b=>b.id==='games.tic_tac_toe'&&b.arguments.mode==='human'),/Lobby posted/);
  await player.client.message.sync(scopeId,{catchUp:true});
  const lobby=(await player.client.message.read(scopeId)).messages.find(m=>m.authorIdentity===review.identityId && openCard(m.text).buttons.some(b=>b.arguments.step==='join'));
  assert.ok(lobby);
  await o.press(scopeId,lobby.operationId,'join');
  let final;
  for(const [turn,cell] of [[x,0],[o,3],[x,1],[o,4],[x,2]]){
    final=await turn.press(scopeId,lobby.operationId,b=>b.arguments.step==='move'&&b.arguments.cell===cell);
  }
  assert.match(final,/"data-stage":"finished"/);
  t.diagnostic('Two authenticated players finished a game on the shared card.');
  const revision=async()=>{await client.message.sync(root,{catchUp:true});return Number((await client.community.ownership(root)).revision);};
  const manager='role_'+'c'.repeat(51)+'a',colour='role_'+'e'.repeat(51)+'a';
  for(const [roleId,name,position,permissions] of [[manager,'Bot role manager',30,Number(permissionMask(['assignRoles','manageRoles']))],[colour,'Blue',1,0]]){
    await client.roles.change({scopeId:root,revision:await revision(),requestId:newRequestId(),change:{kind:'put',roleId,roleRevision:0,name,position,permissions}});
  }
  await client.roles.change({scopeId:root,revision:await revision(),requestId:newRequestId(),change:{kind:'assign',roleId:manager,roleRevision:1,identityId:review.identityId}});
  const config=path.join(desktop,'config','roles','reaction_roles.json');
  await mkdir(path.dirname(config),{recursive:true});
  const group={title:'Colours',description:'Choose one',type:'any',roles:[{role:'Blue',description:'Blue'}]};
  await writeFile(config,JSON.stringify([group]));
  const settings=await x.command('roles'),args=[settings.scopeId,settings.messages.messages[0].operationId];
  assert.match(await x.press(...args,'channel',{choice:'0'}),/Channel saved/);
  assert.match(await x.press(...args,'publish'),/Published one role picker/);
  await player.client.message.sync(scopeId,{catchUp:true});
  const picker=(await player.client.message.read(scopeId)).messages.find(m=>m.authorIdentity===review.identityId && openCard(m.text).buttons.some(b=>b.id==='roles.pick'));
  assert.ok(picker);
  for(const held of [true,false]){
    await o.press(scopeId,picker.operationId,b=>b.id==='roles.pick');
    await client.message.sync(root,{catchUp:true});
    assert.equal((await client.roles.list(root)).roles[colour].members.includes(player.identity.identityId),held);
  }
});
