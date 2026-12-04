import assert from 'node:assert/strict';
import test from 'node:test';
import {writeFile, truncate} from 'node:fs/promises';
import {communityFixture, id} from './helpers/community-fixture.mjs';
import {CommunitySync} from '../.build/modules/community-builder/sync.js';
import {parseSetup} from '../.build/modules/community-builder/config.js';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createClient} from '@pulchra/standard-library';

test('community Sync updates all four profile fields and converges across restart', async t => {
  const config = {community:{name:'Garden',description:'A place to talk',imageURL:'icon.png',backgroundImageURL:'banner.png'}};
  const f = await communityFixture(config); t.after(f.close);
  await writeFile(new URL('icon.png',f.file),Buffer.from('icon fixture'));
  await writeFile(new URL('banner.png',f.file),Buffer.from('banner fixture'));
  let current = {revision:'0',name:'Old',description:'Old description',has_icon:false,has_banner:false,can_edit:true};
  const writes=[];
  f.community.branding=async op=>{
    if(op.kind==='get')return structuredClone(current);
    assert.equal(op.expected_revision,current.revision);
    writes.push(op);
    current={...current,revision:id(writes.length),name:op.name,description:op.description,
      has_icon:op.icon.kind==='replace'||current.has_icon,has_banner:op.banner.kind==='replace'||current.has_banner};
    return structuredClone(current);
  };
  const endpoint = f.community.branding;
  const server = createServer(async (req,res)=>{
    assert.equal(req.url,`/v1/communities/${id(1)}/native/community-branding`);
    assert.equal(req.headers.authorization,`Bearer ${id(8)}`);
    let raw=''; for await (const chunk of req) raw+=chunk;
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(await endpoint(JSON.parse(raw))));
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  f.community.branding=createClient({endpoint:`http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`,
    token:id(8),author_id:id(3),channel_id:id(11),community_access:true}).community.branding;
  await f.module.sync(f.context({section:'community'}));
  assert.doesNotMatch(f.status(),/Stopped|cannot be changed/);
  assert.equal(writes.length,1);
  assert.deepEqual([current.name,current.description,current.has_icon,current.has_banner],['Garden','A place to talk',true,true]);
  assert.equal(writes[0].icon.content_base64,Buffer.from('icon fixture').toString('base64'));
  const sync=()=>new CommunitySync(f.client,parseSetup(config),f.file,Date.now()+60000,new URL('uploads/',f.file));
  assert.equal((await sync().assess()).community.percent,100);
  await sync().run('community');
  assert.equal(writes.length,1,'A restarted builder must not reupload unchanged images');
  await writeFile(new URL('icon.png',f.file),Buffer.from('new icon'));
  assert.equal((await sync().assess()).community.matched,3);
  await sync().runAll();
  assert.equal(writes.length,2,'Sync all includes community settings');
  assert.equal(writes[1].banner.kind,'keep');
  current.revision=id(99); current.has_banner=false;
  assert.equal((await sync().assess()).community.matched,2,'Peer edits invalidate cached image matches');
});

test('blank fields preserve current branding; denied permission and stale revisions do not overwrite it', async t=>{
  const config={community:{name:'New name',description:'',imageURL:'',backgroundImageURL:''}};
  const f=await communityFixture(config); t.after(f.close);
  let current={revision:id(1),name:'Old name',description:'Keep me',has_icon:true,has_banner:true,can_edit:false};
  let writes=0,conflict=false;
  f.community.branding=async op=>{
    if(op.kind==='get')return structuredClone(current);
    if(conflict)throw Object.assign(new Error('Revision conflict'),{status:409});
    assert.equal(op.description,'Keep me');
    assert.deepEqual([op.icon,op.banner],[{kind:'keep'},{kind:'keep'}]);
    writes++; current={...current,name:op.name,revision:id(2)}; return structuredClone(current);
  };
  const sync=()=>new CommunitySync(f.client,parseSetup(config),f.file,Date.now()+60000,new URL('uploads/',f.file));
  assert.equal((await sync().assess()).community.blocked,1);
  await assert.rejects(sync().run('community'),/Manage community profile/);
  assert.equal(writes,0);
  current.can_edit=true; conflict=true;
  await assert.rejects(sync().run('community'),error=>error.status===409);
  assert.equal(writes,0);
  conflict=false; await sync().run('community');
  assert.equal(writes,1);
  assert.equal((await sync().assess()).community.percent,100);
});

test('an uncertain update is not automatically replayed; a new click reads the committed state', async t=>{
  const f=await communityFixture({community:{name:'New'}}); t.after(f.close);
  let current={revision:'0',name:'Old',description:'Keep',has_icon:false,has_banner:false,can_edit:true};
  let updates=0;
  const server=createServer(async(req,res)=>{
    let raw='';for await (const chunk of req)raw+=chunk;
    const op=JSON.parse(raw);
    if(op.kind==='update'){
      updates++;current={...current,revision:id(updates),name:op.name};
      res.writeHead(503).end('{}');return;
    }
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(current));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  f.community.branding=createClient({endpoint:`http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`,
    token:id(8),author_id:id(3),channel_id:id(11),community_access:true}).community.branding;
  const sync=()=>new CommunitySync(f.client,parseSetup({community:{name:'New'}}),f.file,Date.now()+60000,new URL('uploads/',f.file));
  await assert.rejects(sync().run('community'),error=>error.status===503);
  assert.equal(updates,1);
  await sync().run('community');assert.equal(updates,1);
});

test('profile text limits follow native character limits and invalid image sources never write', async t=>{
  assert.equal(parseSetup({community:{name:'🌟'.repeat(128)}}).community.name.length,256);
  assert.throws(()=>parseSetup({community:{name:'x'.repeat(129)}}),/128 characters/);
  assert.throws(()=>parseSetup({community:{description:'x'.repeat(2049)}}),/2048 characters/);
  assert.throws(()=>parseSetup({community:{name:'bad\nname'}}),/control characters/);
  const f=await communityFixture({});t.after(f.close);
  for(const imageURL of ['https://example.com/icon.png','missing.png']){
    const sync=new CommunitySync(f.client,parseSetup({community:{imageURL}}),f.file,Date.now()+60000,new URL('uploads/',f.file));
    await assert.rejects(sync.run('community'));
  }
  const oversized=new URL('oversized.png',f.file);
  await writeFile(oversized,'');
  for(const [key,limit] of [['imageURL',2],['backgroundImageURL',8]]){
    await truncate(oversized,limit*1024*1024+1);
    const sync=new CommunitySync(f.client,parseSetup({community:{[key]:'oversized.png'}}),f.file,Date.now()+60000,new URL('uploads/',f.file));
    await assert.rejects(sync.run('community'),new RegExp(`${limit} MiB`));
  }
  assert.equal(f.writes.length,0);
});

test('configured theme syncs, converges, and blank theme preserves the saved color', async t => {
  const config={community:{themeColor:'#ea3434'}};
  const f=await communityFixture(config); t.after(f.close);
  const sync=value=>new CommunitySync(f.client,parseSetup(value),f.file,Date.now()+60000,new URL('uploads/',f.file));
  assert.equal((await sync(config).assess()).community.matched,0);
  await sync(config).run('community');
  assert.equal((await f.community.branding({kind:'get'})).theme_color,'#ea3434');
  assert.equal((await sync(config).assess()).community.percent,100);
  await sync(config).runAll();
  await sync({community:{name:'Renamed',themeColor:''}}).run('community');
  assert.equal((await f.community.branding({kind:'get'})).theme_color,'#ea3434');
  for (const themeColor of ['red','#fff','#zzzzzz']) {
    assert.throws(()=>parseSetup({community:{themeColor}}),/themeColor/);
  }
});
