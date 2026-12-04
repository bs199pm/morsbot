import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createClient} from '@pulchra/standard-library';
import {communityFixture, id} from './helpers/community-fixture.mjs';
import {parseSetup} from '../.build/modules/community-builder/config.js';
import {CommunityBuilderModule} from '../.build/modules/community-builder.js';

const nodes = tree => [tree, ...tree.children.flatMap(nodes)];
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');

test('emoji setup validates native names and rejects duplicate or incomplete entries', () => {
  assert.deepEqual(parseSetup({emojis:[{name:'67',imageURL:'67.gif'}]}).emojis, [{name:'67',imageURL:'67.gif'}]);
  for (const emojis of [{}, [{name:'wave'}], [{name:'wave',imageURL:''}], [{name:':wave:',imageURL:'wave.gif'}],
    [{name:'x'.repeat(33),imageURL:'wave.gif'}], [{name:'wave',imageURL:'a.gif'},{name:'wave',imageURL:'b.gif'}],
    [{name:'wave',imageURL:'wave.gif',unknown:true}]]) assert.throws(() => parseSetup({emojis}));
});

async function fixture(t, setup, {failFirst=false, failureStatus=503}={}) {
  const f = await communityFixture(setup); t.after(f.close);
  const entries = [], uploads = [];
  const server = createServer(async (req,res) => {
    let raw=''; for await(const chunk of req) raw+=chunk;
    assert.equal(req.headers.authorization, `Bearer ${id(2)}`);
    const body=JSON.parse(raw), route=req.url.split('/').at(-1);
    res.setHeader('Content-Type','application/json');
    if(route==='assets') {
      assert.equal(body.kind,'emojis');
      const start=body.after ? entries.findIndex(e=>e.id===body.after)+1 : 0;
      const rows=entries.slice(start,start+3); // Exercise pagination.
      res.end(JSON.stringify({rows,next:start+3<entries.length?rows.at(-1).id:null}));return;
    }
    if(route==='community-emojis') {
      uploads.push(body);
      assert.deepEqual(Object.keys(body).sort(), ['content_base64','name','operation_id']);
      assert.match(body.operation_id,/^[a-f0-9]{64}$/);
      if(failFirst && uploads.length===1){res.writeHead(failureStatus).end(JSON.stringify({error:failureStatus}));return;}
      const entry={id:'ce_'+id(entries.length+1).slice(-28),name:body.name};
      entries.push(entry);res.end(JSON.stringify({id:entry.id}));return;
    }
    const map={'bot-commands':[f.client.command.request,body],query:[f.community.query,body.query],command:[f.community.command,body.command],admin:[f.permission.admin,body],'channel-settings':[f.channel.settings,body]};
    assert.ok(map[route],route);
    const [method,arg]=map[route];res.end(JSON.stringify(await method(arg)));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const client=createClient({endpoint:`http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`,token:id(2),author_id:id(3),channel_id:id(11),community_access:true});
  const sync=section=>f.module.sync({...f.context({section}),client});
  return {...f,client,entries,uploads,sync};
}

test('Sync emojis and Sync all import eleven GIFs through HTTP and repeated sync adds none', {timeout:15000}, async t => {
  const emojis=Array.from({length:11},(_,i)=>({name:`emoji_${i}`,imageURL:`${i}.gif`}));
  const f=await fixture(t,{emojis});
  for(const [i,e] of emojis.entries())await writeFile(new URL(e.imageURL,f.file),Buffer.concat([gif,Buffer.from([i])]));
  await f.module.manage({client:f.client,replyPrivate:async()=>{}});
  for(const section of ['emojis','all']) {
    await f.sync(section);
    assert.doesNotMatch(f.status(),/Stopped/);
    assert.equal(f.entries.length,11);
    assert.equal(f.uploads.length,11);
  }
  assert.ok(nodes(f.tree()).some(node=>node.id==='sync-emojis'));
  assert.match(f.status(),/11\/11 names matched/);
  assert.doesNotMatch(f.status(), /unchanged/);
  assert.deepEqual(f.uploads.map(request=>request.name).sort(),emojis.map(emoji=>emoji.name).sort());
  for(const request of f.uploads)assert.deepEqual(Buffer.from(request.content_base64,'base64'),await readFile(new URL(emojis.find(emoji=>emoji.name===request.name).imageURL,f.file)));
});

test('failed emoji upload survives module restart and source changes with the same saved request', async t => {
  const f=await fixture(t,{emojis:[{name:'wave',imageURL:'wave.gif'}]},{failFirst:true});
  await writeFile(new URL('wave.gif',f.file),gif);
  await f.sync('emojis');assert.match(f.status(),/Stopped/);
  await writeFile(new URL('wave.gif',f.file),'changed source');
  const restarted = new CommunityBuilderModule(f.file, new URL('./uploads/',f.file));
  await restarted.sync({...f.context({section:'all'}),client:f.client});assert.doesNotMatch(f.status(),/Stopped/);
  assert.deepEqual(f.uploads[0],f.uploads[1]);
  await writeFile(new URL('wave.gif',f.file),'changed source');
  await f.sync('emojis');assert.equal(f.uploads.length,2);
  assert.doesNotMatch(f.status(), /unchanged/);
});

test('denied emoji uploads stop and retry after authorization recovers; rejected images can be corrected', async t => {
  for (const failureStatus of [403,400]) {
    const f=await fixture(t,{emojis:[{name:'wave',imageURL:'wave.gif'}]},{failFirst:true,failureStatus});
    await writeFile(new URL('wave.gif',f.file),gif);
    await f.sync('emojis');assert.match(f.status(),/Stopped/);assert.match(f.status(),/Emoji wave/);
    if(failureStatus===403) assert.match(f.status(),/Permission denied/);
    await writeFile(new URL('wave.gif',f.file),Buffer.concat([gif,Buffer.from('corrected')]));
    await f.sync('emojis');assert.doesNotMatch(f.status(),/Stopped/);
    assert.equal(f.uploads.length,2);
    if(failureStatus===403) assert.deepEqual(f.uploads[1],f.uploads[0]);
    else assert.notEqual(f.uploads[1].operation_id,f.uploads[0].operation_id);
  }
});

test('missing and oversized emoji files stop uploads and report the affected emoji', async t => {
  const f=await fixture(t,{emojis:[{name:'wave',imageURL:'wave.gif'}]});
  await f.sync('emojis');assert.match(f.status(),/wave/);assert.match(f.status(),/Stopped/);
  await writeFile(new URL('wave.gif',f.file),Buffer.alloc(2*1024*1024+1));
  await f.sync('emojis');assert.match(f.status(),/2 MiB/);
  assert.equal(f.uploads.length,0);
});
