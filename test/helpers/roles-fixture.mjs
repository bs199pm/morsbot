import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {RolesModule} from '../../.build/modules/roles.js';
import {slashCommands} from '@pulchra/standard-library/commands';
import {createClient, channelClient} from '../../node_modules/@pulchra/standard-library/src/client.mjs';
import {createCommandsHandler} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {embedTree, updateTree} from './embed-tree.mjs';

export const id = n => n.toString(16).padStart(64, '0');
export const nodes = node => [node, ...node.children.flatMap(nodes)];
export const fields = tree => Object.fromEntries(nodes(tree).filter(n => n.field?.value !== undefined).map(n => [n.field.name, n.field.value]));
export async function rolesFixture(t) {
  const root = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'roles-')) + path.sep);
  const config = new URL('reaction_roles.json', root);
  await writeFile(config, await readFile(new URL('../../modules/roles/reaction_roles.json', import.meta.url)));
  let module = new RolesModule(config, root), tree, sequence = 100, policy = 1;
  const posts = new Map(), assignments = new Map(), mutations = [], replies = [], edits = [], deletions = [], errors = [];
  const roleNames = ['Suffering', 'Recovering', 'Adult', 'Minor', 'He/Him/His', 'She/Her/Hers'];
  let roleRows = roleNames.map((name, i) => ({id: id(20 + i), name, kind: 'custom', revision: '1', position: i + 1}));
  let failRole = '', allowed = true, assignable = true;
  const server = createServer(async (request, response) => {
    const answer = value => {response.writeHead(200, {'Content-Type': 'application/json'}); response.end(JSON.stringify(value));};
    try {
      let raw = ''; for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw || '{}'), url = request.url;
      if (url.endsWith('/native/admin')) {
        if (body.kind === 'inspect_access') return answer({kind: 'inspection', access: {effective: allowed ? '549755814019' : '0', denial: null}});
        if (body.kind === 'list_roles') return answer({kind: 'roles', rows: roleRows, policy_revision: String(policy), highest_position: 100});
        if (body.kind === 'list_members') return answer({kind: 'members', rows: [{id: body.filter.search, state: 'active', can_assign_roles: assignable,
          assignments: assignments.get(body.filter.search) ?? []}], next_cursor: null});
        assert.ok(['assign_role', 'unassign_role'].includes(body.kind));
        assert.equal(body.expected_policy_revision, String(policy));
        const role = roleRows.find(row => row.id === body.role_id); assert.ok(role); assert.equal(body.expected_role_revision, role.revision);
        if (!assignable || failRole === role.name || role.kind !== 'custom' || role.position >= 100) return answer({kind: 'error', code: 'unauthorized'});
        const held = assignments.get(body.member_id) ?? [];
        const existing = held.find(row => row.role_id === role.id);
        if (body.kind === 'assign_role') {assert.equal(existing, undefined); held.push({role_id: role.id, revision: String(++policy)});}
        else {assert.ok(existing); assert.equal(body.expected_assignment_revision, existing.revision); held.splice(held.indexOf(existing), 1); policy++;}
        assignments.set(body.member_id, held); mutations.push(body);
        return answer({kind: 'saved', policy_revision: String(policy)});
      }
      if (url.endsWith('/native/query')) {
        const query = body.query;
        if (query.kind === 'channels') return answer({kind: 'channels', args: {value: {rows: [3, 4, 5].map(n => ({channel_id: 'channel05_' + id(n), name: n === 3 ? 'general' : `roles-${n}`})), next_cursor: null}}});
        assert.equal(query.kind, 'posts');
        return answer({kind: 'posts', args: {value: {rows: [...posts.entries()].filter(([, post]) => 'channel05_' + post.channel === query.args.channel_id)
          .map(([key, post]) => ({post_id: 'post05_' + key, channel_id: query.args.channel_id, revision: String(post.revision)})), next_cursor: null}}});
      }
      if (url.endsWith('/native/bot-commands')) {
        assert.ok(Buffer.byteLength(JSON.stringify(body)) + 1024 <= 32768, 'Signed reply size including envelope margin');
        replies.push(body);
        if (body.action?.kind === 'respond') {
          assert.equal(body.action.ephemeral, true);
          assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 32768);
          tree = embedTree(body.action.embed_html);
        } else if (body.kind === 'respond_interaction' && (body.embed_html || body.updates?.length)) tree = updateTree(tree, body.embed_html ?? body.updates);
        else if (body.kind === 'respond_interaction_ephemeral') embedTree(body.embed_html);
        return answer({id: id(++sequence)});
      }
      if (url.endsWith('/messages')) {
        assert.equal(body.channel_id, url.split('/').at(-2));
        if (!posts.has(body.operation_id)) posts.set(body.operation_id, {channel: body.channel_id, tree: embedTree(body.embed_html), revision: 1});
        return answer({id: body.operation_id});
      }
      if (url.endsWith('/actions')) {
        const post = posts.get(body.message_id); assert.ok(post, body.kind);
        assert.equal(post.channel, url.split('/').at(-2));
        assert.equal(body.expected_revision, post.revision);
        if (body.kind === 'message.delete') {posts.delete(body.message_id); deletions.push(body);}
        else {assert.equal(body.kind, 'message.edit'); post.tree = embedTree(body.embed_html); post.revision++; edits.push(body);}
        return answer({id: body.operation_id});
      }
      assert.fail('Unexpected route ' + url);
    } catch (error) {errors.push(error); response.writeHead(400); response.end(JSON.stringify({error: error.message}));}
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const client = createClient({endpoint: `http://127.0.0.1:${server.address().port}/v1/communities/${id(1)}`, token: id(9), author_id: id(2), channel_id: id(3), community_access: true});
  const interactions = new Map();
  const dispatch = async (actionId, options, {channel = id(3), source = id(80), user = id(10)} = {}) => {
    if (!interactions.has(channel)) interactions.set(channel, createInteractionsHandler(channelClient(client, channel), {
      'roles.manage': context => module.update(context), 'roles.pick': context => module.pick(context),
    }));
    const number = ++sequence;
    await interactions.get(channel)({next: String(number), rows: [{id: id(number), actor: user, channel, action: {kind: 'interact', bot: id(2), action_id: actionId,
          source: {post_id: source, revision: id(81), button: 0}, arguments: options, expires_at_ms: Date.now() + 60000}}]});
    if (errors.length) throw errors[0];
  };
  const open = async () => {
    const handler = createCommandsHandler(client, slashCommands(module), id(7));
    await handler({next: '1', rows: [{id: id(++sequence), actor: id(10), channel: id(3), action: {kind: 'invoke', name: 'roles', bot: id(2),
          catalog_revision: id(7), expires_at_ms: Date.now() + 60000, arguments: {}}}]});
  };
  const click = async (button, draft = {}) => {
    const node = nodes(tree).find(node => node.id === button); assert.ok(node, `Missing button ${button}`);
    const binding = node.action ?? node.events?.click; assert.equal(binding.required_permissions, '549755813888');
    await dispatch(binding.id, {...fields(tree), ...draft, ...node.arguments});
  };
  const choose = async (post, button, user = id(11)) => {
    const node = nodes(posts.get(post).tree).find(node => node.id === 'pick-' + button); assert.ok(node);
    assert.equal(node.action.required_permissions, '0');
    await dispatch(node.action.id, node.arguments, {channel: posts.get(post).channel, source: post, user});
  };
  const close = async () => {server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(root, {recursive: true, force: true});};
  t?.after(close);
  return {root, config, client, open, click, choose, dispatch, posts, assignments, mutations, replies, edits, deletions, errors, close,
    tree: () => tree, restart: () => {module = new RolesModule(config, root);}, groups: async () => JSON.parse(await readFile(config, 'utf8')),
    setRoles: value => {roleRows = value;}, roles: () => roleRows, setFailRole: value => {failRole = value;}, setAllowed: value => {allowed = value;}, setAssignable: value => {assignable = value;}};
}
