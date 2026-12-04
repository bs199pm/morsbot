import assert from 'node:assert/strict';
import test from 'node:test';
import {commandDefinitions,slashCommands} from '@pulchra/standard-library/commands';
import {MorsbotModule} from '../.build/modules/morsbot.js';
import {requestedPermissions} from '../desktop/bot-permissions.mjs';

const module=new MorsbotModule();
const id = n => n.toString(16).padStart(64, '0');
const DAY = 86400000;
const now = Date.now();
const post = (n, {channel = 4, user = 2, age = 0, revision = '1'} = {}) => ({
  post_id: `post05_${id(n)}`, channel_id: `channel05_${id(channel)}`,
  author_profile_id: `profile05_${id(user)}`, created_at_ms: String(now - age * DAY), revision,
});

function fixture(rows, {options = {}, failDelete, queryPage, expiresAt = Date.now() + 60000} = {}) {
  const deleted = [], replies = [], queries = [];
  const client = {authorId: id(1),
    communityId: id(3),
    channelId: id(4),
    permission: {
      can: async () => true
    },
    community: {
      query: async query => {
        queries.push(query);
        assert.equal(query.kind, 'posts');
        const visible = rows.filter(row => row.channel_id === query.args.channel_id);
        const offset = Number(query.args.page.cursor ?? 0);
        return queryPage?.(query) ?? {kind: 'posts', args: {value: {
              rows: visible.slice(offset, offset + 100), next_cursor: offset + 100 < visible.length ? String(offset + 100) : null,
            }}};
      }
    },
    message: {
      delete: async (message, revision, options) => {
        if (failDelete) await failDelete(message, deleted.length);
        const index = rows.findIndex(row => row.post_id === `post05_${message}` && row.channel_id === `channel05_${options.channelId}`);
        assert.ok(index >= 0);
        assert.equal(revision, Number(rows[index].revision));
        deleted.push({message, revision, options});
        rows.splice(index, 1);
        return {id: options.operationId};
      }
    }};
  return {rows,deleted,replies,queries,run:()=>module.clear({client,id:id(90),channelId:id(4),userId:id(2),
    expiresAt,options,replyPrivate:async body=>{replies.push({body});}})};
}

test('/morsbot clear is registered with optional channel, user and days and administrator access', () => {
  const definition = commandDefinitions(slashCommands(module,{module:'morsbot'})).find(command => command.name === 'morsbot clear');
  assert.ok(definition, '/morsbot clear must be in the production catalog');
  assert.equal(definition.required_permissions, '549755813888');
  assert.deepEqual(definition.options.map(({name, kind, required}) => ({name, type: kind, required})).sort((a,b) => a.name.localeCompare(b.name)), [
    {name: 'channel', type: 'channel', required: false},
    {name: 'days', type: 'integer', required: false},
    {name: 'user', type: 'user', required: false},
  ]);
  assert.ok(requestedPermissions.includes('moderateMessages'));
});

test('the clear handler with no arguments clears all pages and ages in the invoking channel only', async () => {
  const f = fixture([...Array.from({length: 205}, (_, n) => post(1000 + n, {age: n, user: n % 2 + 1, revision: '3'})), post(2000, {channel: 5})]);
  await f.run();
  assert.equal(f.deleted.length, 205);
  assert.deepEqual(f.rows.map(row => row.post_id), [`post05_${id(2000)}`]);
  assert.equal(f.queries.length, 3);
  assert.equal(f.replies.length, 1);
  assert.match(f.replies[0].body, /Deleted 205 messages/);
  await f.run();
  assert.equal(f.deleted.length, 205, 'replayed invocation does not delete twice');
});

test('channel, user and days filters combine and preserve all nonmatching messages', async () => {
  const f = fixture([post(100), post(101, {channel: 5, user: 2, age: 1}), post(102, {channel: 5, user: 3, age: 1}),
    post(103, {channel: 5, user: 2, age: 8}), post(104, {channel: 5, user: 2, age: -1})],
  {options: {channel: id(5), user: id(2), days: 7}});
  await f.run();
  assert.deepEqual(f.deleted.map(row => row.message), [id(101)]);
  assert.ok(f.deleted.every(row => row.options.channelId === id(5)));
  assert.match(f.replies[0].body, /Deleted 1 message/);
});

for (const options of [{days: 0}, {days: -1}, {days: 1.5}, {days: '7'}, {days: Number.MAX_SAFE_INTEGER}, {user: ''}, {channel: ''}]) {
  test(`invalid options cannot widen a destructive clear: ${JSON.stringify(options)}`, async () => {
    const f = fixture([post(100)], {options});
    await f.run();
    assert.equal(f.deleted.length, 0);
    assert.equal(f.queries.length, 0);
    assert.equal(f.replies.length, 1);
  });
}

test('user-only filter includes old posts; days-only filter includes every author and the exact cutoff', async t => {
  t.mock.method(Date, 'now', () => now);
  const rows = [post(100, {user: 2, age: 90}), post(101, {user: 3, age: 7}), post(102, {user: 2, age: 1})];
  const user = fixture(structuredClone(rows), {options: {user: id(2)}});
  await user.run();
  assert.deepEqual(user.deleted.map(row => row.message), [id(100), id(102)]);
  const days = fixture(structuredClone(rows), {options: {days: 7}});
  await days.run();
  assert.deepEqual(days.deleted.map(row => row.message), [id(101), id(102)]);
});

test('empty channels and no matches produce a private zero count', async () => {
  for (const rows of [[], [post(100, {user: 3})]]) {
    const f = fixture(rows, {options: {user: id(2)}});
    await f.run();
    assert.equal(f.deleted.length, 0);
    assert.match(f.replies[0].body, /Deleted 0 messages/);
    }
});

test('permission loss stops deletion and reports the confirmed partial count', async () => {
  const f = fixture([post(100), post(101), post(102)], {failDelete: (_message, count) => {
    if (count === 1) throw Object.assign(new Error('Denied'), {status: 403});
  }});
  await f.run();
  assert.equal(f.deleted.length, 1);
  assert.match(f.replies[0].body, /Deleted 1 message.*Clear stopped:.*Moderate messages/);
});

test('changed or already deleted posts are skipped without preventing remaining deletions', async () => {
  const f = fixture([post(100), post(101), post(102)], {failDelete: message => {
    if (message !== id(102)) throw Object.assign(new Error('Changed'), {status: message === id(100) ? 409 : 404});
  }});
  await f.run();
  assert.deepEqual(f.deleted.map(row => row.message), [id(102)]);
  assert.match(f.replies[0].body, /Deleted 1 message.*Skipped 2 messages/);
});

test('uncertain writes stop and never claim the affected message was deleted', async () => {
  const f = fixture([post(100), post(101)], {failDelete: () => {throw Object.assign(new Error('Network failure'), {uncertain: true});}});
  await f.run();
  assert.equal(f.deleted.length, 0);
  assert.match(f.replies[0].body, /Deleted 0 messages.*could not be confirmed/);
});

test('a repeating history cursor stops before any deletion', async () => {
  const f = fixture([post(100)], {queryPage: () => ({kind: 'posts', args: {value: {rows: [post(100)], next_cursor: 'same'}}})});
  await f.run();
  assert.equal(f.deleted.length, 0);
  assert.equal(f.queries.length, 2);
  assert.match(f.replies[0].body, /pagination did not advance/);
});

test('malformed history fails before deletion', async () => {
  for (const row of [{...post(100), revision: 'bad'}, {...post(100), created_at_ms: ''}, post(100, {channel: 5})]) {
    const f = fixture([], {queryPage: () => ({kind: 'posts', args: {value: {rows: [row], next_cursor: null}}})});
    await f.run();
    assert.equal(f.deleted.length, 0);
    assert.match(f.replies[0].body, /Clear stopped/);
  }
});

test('approaching invocation expiry stops with an accurate partial result', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const f = fixture([post(100), post(101)], {expiresAt: now + 60000, failDelete: () => {clock += 56000;}});
  await f.run();
  assert.equal(f.deleted.length, 1);
  assert.match(f.replies[0].body, /Deleted 1 message.*time limit.*Run it again/);
});
