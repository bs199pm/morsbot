import assert from 'node:assert/strict';
import test from 'node:test';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createClient} from '@pulchra/standard-library';
import {communityFixture, id} from './helpers/community-fixture.mjs';
import {parseSetup} from '../.build/modules/community-builder/config.js';
import {communitySoundbite, discardRejectedSoundbite} from '../.build/modules/community-builder/community-soundbite.mjs';
import {progressBits} from '../.build/modules/community-builder/live-progress.js';

function mp3() {
  const executable = fileURLToPath(new URL(`../bin/media-tools/ffmpeg${process.platform === 'win32' ? '.exe' : ''}`,
    import.meta.resolve('@pulchra/standard-library')));
  return execFileSync(executable, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
    '-t', '11', '-ac', '2', '-f', 'mp3', 'pipe:1'], {windowsHide: true, timeout: 15000});
}

test('soundbites report each confirmed upload before starting the next clip', async t => {
  const f = await communityFixture({soundbites: ['first', 'second'].map(name => ({name, audioURL: 'clip.mp3'}))}); t.after(f.close);
  await writeFile(new URL('clip.mp3', f.file), mp3());
  const entries = [], progress = () => progressBits.reduce((sum, bit) => sum + (f.progressStates.at(-1).values[`soundbites_${bit}`] ? bit : 0), 0);
  f.asset.get = async () => ({rows: entries, next: null});
  f.asset.communitySoundbites = async request => {
    assert.equal(progress(), entries.length * 50, 'the previous clip must already be reported');
    const entry = {id: `sb_${String(entries.length + 1).repeat(28)}`, name: request.name};
    entries.push(entry); return {id: entry.id};
  };
  await f.module.sync(f.context({section: 'soundbites', progress_token: 'soundbite-progress'}));
  assert.equal(entries.length, 2);
  assert.deepEqual(f.progressStates.filter(state => state.values.sync_live).map(state =>
    progressBits.reduce((sum, bit) => sum + (state.values[`soundbites_${bit}`] ? bit : 0), 0)), [0, 50, 100]);
});

test('soundbite configuration rejects invalid names, duplicate names and missing audio', () => {
  assert.throws(() => parseSetup({soundbites: [{name: 'bad-name', audioURL: 'clip.mp3'}]}), /Soundbite name/);
  assert.throws(() => parseSetup({soundbites: [{name: 'clip'}]}), /audioURL/);
  assert.throws(() => parseSetup({soundbites: [{name: 'clip', audioURL: 'a'}, {name: 'clip', audioURL: 'b'}]}), /Duplicate soundbite/);
  assert.throws(() => parseSetup({soundbites: {}}), /array/);
});

test('builder syncs MP3 and optional image through the HTTP client, limits audio, paginates and converges', async t => {
  const setup = {soundbites: [{name: 'scary_music', audioURL: './clip.mp3', imageURL: './icon.gif'}]};
  const f = await communityFixture(setup); t.after(f.close);
  await writeFile(new URL('./clip.mp3', f.file), mp3());
  const image = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
  await writeFile(new URL('./icon.gif', f.file), image);
  const requests = [], entries = [{id: `sb_${'1'.repeat(28)}`, name: 'unlisted'}];
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.headers.authorization, `Bearer ${id(2)}`);
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      if (req.url.endsWith('/assets')) {
        assert.equal(body.kind, 'soundbites');
        res.end(JSON.stringify(body.after ? {rows: entries.slice(1), next: null} : {rows: entries.slice(0, 1), next: 'page2'}));
      } else {
        assert.ok(req.url.endsWith('/community-soundbites'));
        requests.push(body);
        const entry = {id: `sb_${'2'.repeat(28)}`, name: body.name}; entries.push(entry);
        res.end(JSON.stringify({id: entry.id}));
      }
    } catch (error) {res.writeHead(400).end(JSON.stringify({error: error.message}));}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  f.client.asset = createClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`,
    token: id(2), author_id: id(3), channel_id: id(11), community_access: true}).asset;
  await f.open();
  assert.match(f.status(), /sync-soundbites/);
  await f.module.sync(f.context({section: 'soundbites'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(requests.length, 1);
  const wav = Buffer.from(requests[0].content_base64, 'base64');
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 48000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), 960000);
  assert.equal(wav.length, 960044);
  assert.deepEqual(Buffer.from(requests[0].image_base64, 'base64'), image);
  assert.match(f.status(), /1\/1 names matched/);
  await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(requests.length, 1);
});

test('soundbite retries keep exact bytes across source edits; rejected requests can be corrected', async t => {
  const f = await communityFixture({}); t.after(f.close);
  const spec = {name: 'clip', audioURL: './clip.mp3'};
  const storage = new URL('./uploads/', f.file);
  await writeFile(new URL('./clip.mp3', f.file), mp3());
  const first = await communitySoundbite(spec, f.file, id(1), id(3), storage);
  assert.equal(first.image_base64, undefined);
  await writeFile(new URL('./clip.mp3', f.file), 'invalid audio');
  assert.deepEqual(await communitySoundbite(spec, f.file, id(1), id(3), storage), first);
  await discardRejectedSoundbite(spec, id(1), id(3), storage);
  await assert.rejects(communitySoundbite(spec, f.file, id(1), id(3), storage), /decode/);
  await assert.rejects(communitySoundbite({...spec, audioURL: 'https://example.com/audio.mp3'}, f.file, id(1), id(3), storage), /local files/);
});

test('builder reports an uncertain upload and retries its saved request after local files change', async t => {
  const f = await communityFixture({soundbites: [{name: 'retry', audioURL: './clip.mp3'}]}); t.after(f.close);
  await writeFile(new URL('./clip.mp3', f.file), mp3());
  const requests = [], entries = [];
  f.client.asset = {
    get: async () => ({rows: entries, next: null}),
    communitySoundbites: async request => {
      requests.push(request);
      if (requests.length === 1) throw Object.assign(new Error('Connection lost'), {uncertain: true});
      entries.push({id: `sb_${'3'.repeat(28)}`, name: request.name});
      return {id: entries[0].id};
    },
  };
  await f.module.sync(f.context({section: 'soundbites'}));
  assert.match(f.status(), /Stopped.*Soundbite retry: Upload not confirmed/);
  await writeFile(new URL('./clip.mp3', f.file), 'changed source');
  await f.module.sync(f.context({section: 'soundbites'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.deepEqual(requests[1], requests[0]);
  await f.module.sync(f.context({section: 'soundbites'}));
  assert.equal(requests.length, 2);
});
