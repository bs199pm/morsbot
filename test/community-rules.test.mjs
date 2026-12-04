import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {communityFixture, id} from './helpers/community-fixture.mjs';
import {createClient} from '@pulchra/standard-library';
import {parseSetup} from '../.build/modules/community-builder/config.js';

test('Rules & Terms card sync publishes paragraphs through HTTP and Sync all converges', async t => {
  const config = {rulesAndTerms: ['Be respectful.', 'Respect privacy.']};
  const f = await communityFixture(config); t.after(f.close);
  assert.match(f.status(), /sync-rules/);
  assert.match(f.status(), /Rules & Terms/);
  const admin = f.permission.admin;
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.url, `/v1/communities/${id(1)}/native/admin`);
      assert.equal(req.headers.authorization, `Bearer ${id(8)}`);
      let raw = ''; for await (const chunk of req) raw += chunk;
      const reply = await admin(JSON.parse(raw));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(reply));
    } catch (error) {res.writeHead(error.status ?? 500).end('{}');}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  f.permission.admin = createClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`,
    token: id(8), author_id: id(3), channel_id: id(11), community_access: true}).permission.admin;
  await f.module.sync(f.context({section: 'rules'}));
  assert.doesNotMatch(f.status(), /Stopped|Needs attention/);
  assert.equal(f.rules.markdown, 'Be respectful.\n\nRespect privacy.');
  assert.equal(f.rules.enabled, false, 'Publishing text preserves the acceptance setting');
  assert.equal(f.writes.length, 1);
  assert.match(f.status(), /100% synced/);
  await f.module.sync(f.context({section: 'all'}));
  assert.equal(f.writes.length, 1, 'Unchanged rules must not require acceptance again');
  f.rules.enabled = true;
  config.rulesAndTerms.push('Do not spam.'); await f.save(config);
  await f.module.sync(f.context({section: 'all'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(f.rules.markdown, config.rulesAndTerms.join('\n\n'));
  assert.equal(f.rules.enabled, true);
  assert.equal(f.writes.length, 2);
});

test('Rules & Terms reports permission denial and stale policy without overwriting', async t => {
  const f = await communityFixture({rulesAndTerms: ['Updated rules']}); t.after(f.close);
  f.rules.can_manage = false; await f.open();
  assert.match(f.status(), /Manage discoverability/);
  await f.module.sync(f.context({section: 'rules'}));
  assert.match(f.status(), /Stopped/); assert.equal(f.writes.length, 0);
  f.rules.can_manage = true;
  const admin = f.permission.admin;
  let attempts = 0;
  f.permission.admin = async body => {
    if (body.kind === 'publish_rules') {attempts++; throw Object.assign(new Error('stale'), {status: 409});}
    return admin(body);
  };
  await f.module.sync(f.context({section: 'rules'}));
  assert.match(f.status(), /community changed/);
  assert.equal(attempts, 1); assert.equal(f.rules.markdown, '');
  f.permission.admin = admin; f.deny('publish_rules');
  await f.module.sync(f.context({section: 'rules'}));
  assert.match(f.status(), /Manage discoverability/);
  assert.equal(f.writes.length, 0);
});

test('Rules & Terms validates joined UTF-8 size and handles clearing and omitted config', async t => {
  assert.equal(Buffer.byteLength(parseSetup({rulesAndTerms: ['é'.repeat(8192)]}).rulesAndTerms), 16384);
  assert.throws(() => parseSetup({rulesAndTerms: ['é'.repeat(8192), 'a']}), /16,384/);
  const f = await communityFixture({rulesAndTerms: []}); t.after(f.close);
  Object.assign(f.rules, {markdown: 'Existing', enabled: true});
  await f.module.sync(f.context({section: 'rules'}));
  assert.match(f.status(), /acceptance/); assert.equal(f.writes.length, 0);
  f.rules.enabled = false;
  await f.module.sync(f.context({section: 'rules'}));
  assert.equal(f.rules.markdown, ''); assert.equal(f.writes.length, 1);
  await f.save({}); await f.open();
  assert.doesNotMatch(f.status(), /sync-rules/);
  await f.module.sync(f.context({section: 'all'}));
  assert.equal(f.writes.length, 1);
});

test('a lost rules publication response reconciles on the next sync without republishing', async t => {
  const f = await communityFixture({rulesAndTerms: ['Updated rules']}); t.after(f.close);
  const admin = f.permission.admin;
  f.permission.admin = async body => {
    const result = await admin(body);
    if (body.kind === 'publish_rules') throw Object.assign(new Error('connection lost'), {uncertain: true});
    return result;
  };
  await f.module.sync(f.context({section: 'rules'}));
  assert.match(f.status(), /could not be confirmed/);
  assert.equal(f.writes.length, 1);
  await f.module.sync(f.context({section: 'rules'}));
  assert.doesNotMatch(f.status(), /Stopped/);
  assert.equal(f.writes.length, 1);
});
