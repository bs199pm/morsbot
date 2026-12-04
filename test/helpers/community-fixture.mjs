import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {CommunityBuilderModule} from '../../.build/modules/community-builder.js';
import {embedTree, updateTree} from './embed-tree.mjs';
import {permissionMask, permissionNames} from '@pulchra/standard-library/commands';

export const id = n => n.toString(16).padStart(64, '0');
export const sample = () => ({roles: [], categores: {Uncategorized: {Announcements: {description: '', nsfw: false, nsfwMessage: '', vc: false}},
  General: {Chat: {description: '', nsfw: true, nsfwMessage: '', anon: false, vc: true}, Anonymous: {anon: true}}}});
export async function communityFixture(setup = sample()) {
  const directory = pathToFileURL((await mkdtemp(path.join(tmpdir(), 'community-builder-'))) + path.sep);
  const file = new URL('setup.json', directory);
  await writeFile(file, JSON.stringify(setup));
  const groups = [{channel_group_id: `channel_group05_${id(10)}`, name: 'Unlisted', description: 'Keep this', position: '8', revision: '1'}];
  const channels = [{channel_id: `channel05_${id(11)}`, channel_group_id: null, name: 'Chat', description: 'Keep description', nsfw: false,
    minimum_role: 'moderator', position: '4', revision: '1', internal: false}];
  const settings = new Map([[channels[0].channel_id, {channel_id: channels[0].channel_id, icon: `attachment05_${id(12)}`,
    icon_still: `attachment05_${id(12)}`, calling_enabled: false, nsfw_message: 'Keep warning', mention_color: '#abcdef'}]]);
  const roles = [{id: id(15), kind: 'bot', name: 'Bot', description: '', color: null, position: 50, permissions: '0', revision: '1', mentionable: false, display_separately: false}];
  const writes = [], calls = [], emojis = [], tombstones = new Set(), anonymous = new Set(), access = new Map();
  const scopeState = scope => {
    const row = scope.kind === 'category' ? groups.find(row => row.channel_group_id === `channel_group05_${scope.id}`)
      : channels.find(row => row.channel_id === `channel05_${scope.id}`);
    assert.ok(row, 'access scope must exist');
    if (!access.has(scope.id)) access.set(scope.id, {revision: '7', synced: false, overrides: new Map()});
    const current = access.get(scope.id);
    const category = scope.kind === 'channel' && row.channel_group_id ? {id: row.channel_group_id.slice('channel_group05_'.length),
      revision: scopeState({kind: 'category', id: row.channel_group_id.slice('channel_group05_'.length)}).revision} : null;
    return {...current, category};
  };
  let policy = 1, messagingRevision = 1000, tree, denied = null;
  const rules = {kind: 'rules', enabled: false, markdown: '', revision: null, accepted: true, can_manage: true};
  const validate = (body, keys) => assert.deepEqual(Object.keys(body).sort(), keys.sort());
  let brandingVersion=0;
  const branding={revision:'0',name:'Existing community',description:'Existing description',has_icon:false,has_banner:false,can_edit:true};
  const api = {member: {}, community: {
      async branding(body) {
        if (body.kind === 'get') return structuredClone(branding);
        if (denied === 'community_branding') throw Object.assign(new Error('denied'), {status:403});
        assert.equal(body.kind,'update');
        assert.equal(body.expected_revision,branding.revision);
        writes.push({kind:'community_branding',...body});
        Object.assign(branding,{...(body.theme_color === undefined ? {} : {theme_color:body.theme_color}),name:body.name,description:body.description,revision:id(++brandingVersion),
          has_icon:body.icon.kind==='replace'||branding.has_icon,has_banner:body.banner.kind==='replace'||branding.has_banner});
        return structuredClone(branding);
      },
      async structure(commands) {
        assert.ok(commands.length > 0 && commands.length <= 64);
        const results = [];
        for (const command of commands) results.push(await api.community.command(command));
        return results;
      },
      async query({kind, args}) {
        calls.push(kind);
        assert.equal(args.page.limit, 100);
        const rows = kind === 'channels' ? channels : groups;
        // Exercise pagination even with small directories.
        const index = Number(args.page.cursor ?? 0);
        return {kind, args: {value: {rows: structuredClone(rows.slice(index, index + 1)), next_cursor: index + 1 < rows.length ? String(index + 1) : null}}};
      },
      async command({kind, args}) {
        if (denied === kind) throw Object.assign(new Error('denied'), {status: 403});
        assert.match(args.operation_id, /^op05_[a-f0-9]{64}$/);
        writes.push({kind, ...args});
        const category = kind.includes('channel_group'), rows = category ? groups : channels, key = category ? 'channel_group_id' : 'channel_id';
        let row = rows.find(row => row[key] === args[key]);
        if (kind.startsWith('create_')) {
          assert.equal(row, undefined, 'must not recreate an entity');
          assert.ok(!tombstones.has(args[key]), 'deleted native IDs cannot be reused');
          validate(args, category ? ['operation_id', key, 'name', 'description'] : ['operation_id', key, 'channel_group_id', 'name', 'description', 'nsfw', 'minimum_role']);
          const {operation_id, ...rest} = args;
          row = {...rest, revision: '1', position: '0', internal: false};
          rows.push(row);
          if (!category) settings.set(row.channel_id, {channel_id: row.channel_id, icon: null, icon_still: null, calling_enabled: true, nsfw_message: '', mention_color: null});
        } else if (kind.startsWith('delete_')) {
          assert.equal(args.expected_revision, row.revision);
          validate(args, ['operation_id', key, 'expected_revision', ...(category ? ['delete_child_channels'] : [])]);
          if (category) {
            assert.equal(args.delete_child_channels, false);
            for (const channel of channels) if (channel.channel_group_id === row[key]) channel.channel_group_id = null;
          }
          tombstones.add(row[key]);
          rows.splice(rows.indexOf(row), 1);
        } else {
          assert.equal(args.expected_revision, row.revision, 'must use current revision');
          validate(args, category ? ['operation_id', key, 'expected_revision', 'position'] : ['operation_id', key, 'expected_revision', 'channel_group_id', 'position']);
          row.position = args.position;
          if (!category) row.channel_group_id = args.channel_group_id;
          row.revision = String(BigInt(row.revision) + 1n);
        }
        return {kind: 'committed', args: {receipt: {operation_id: args.operation_id, revision: String(++messagingRevision),
              entity: {kind: category ? 'channel_group' : 'channel', args: {[key]: args[key]}}, exact_replay: false}}};
      }
    },
    channel: {
      async anonymousChannels(body) {
        if (body.kind === 'read') return {rows: body.channel_ids.map(channel_id => ({channel_id, enabled: anonymous.has(channel_id)}))};
        assert.equal(body.kind, 'enable');
        if (denied === 'enable_anonymous') throw Object.assign(new Error('denied'), {status: 403});
        const row = channels.find(row => row.channel_id === body.channel_id);
        assert.ok(row);
        row.revision = String(BigInt(row.revision) + 1n);
        anonymous.add(body.channel_id); writes.push({kind: 'enable_anonymous', channel_id: body.channel_id});
        return {saved: true, revision: row.revision};
      },
      async settings(body) {
        if (body.kind === 'read') return {kind: 'settings', rows: body.channel_ids.map(id => structuredClone(settings.get(id)))};
        if (denied === 'save') throw Object.assign(new Error('denied'), {status: 403});
        validate(body, ['kind', 'operation_id', 'channel_id', 'expected_revision', 'name', 'description', 'nsfw', 'minimum_role', 'icon', 'icon_still', 'calling_enabled', 'nsfw_message', 'mention_color']);
        const row = channels.find(row => row.channel_id === body.channel_id);
        assert.equal(body.expected_revision, row.revision);
        writes.push(structuredClone(body));
        for (const key of ['name', 'description', 'nsfw', 'minimum_role']) row[key] = body[key];
        row.revision = String(BigInt(row.revision) + 1n);
        for (const key of ['icon', 'icon_still', 'calling_enabled', 'nsfw_message', 'mention_color']) settings.get(row.channel_id)[key] = body[key];
        return {kind: 'saved'};
      }
    },
    permission: {
      async admin(body) {
        if (body.kind === 'read_rules') return {...rules, policy_revision: String(policy)};
        if (body.kind === 'publish_rules') {
          validate(body, ['kind', 'operation_id', 'expected_policy_revision', 'enabled', 'markdown']);
          if (denied === body.kind || !rules.can_manage) throw Object.assign(new Error('denied'), {status: 403});
          if (body.expected_policy_revision !== String(policy)) throw Object.assign(new Error('conflict'), {status: 409});
          assert.match(body.operation_id, /^[a-f0-9]{64}$/);
          assert.ok(Buffer.byteLength(body.markdown, 'utf8') <= 16384);
          assert.ok(!body.enabled || body.markdown.trim());
          Object.assign(rules, {enabled: body.enabled, markdown: body.markdown, revision: body.operation_id});
          writes.push(structuredClone(body));
          return {kind: 'saved', operation_id: body.operation_id, policy_revision: String(++policy), exact_replay: false};
        }
        if (body.kind === 'list_roles') return {kind: 'roles', rows: structuredClone(roles), policy_revision: String(policy), can_manage: true, highest_position: roles.find(role => role.kind === 'bot').position, delegable_permissions: permissionMask(permissionNames)};
        if (body.kind === 'read_overwrites') {
          validate(body, ['kind', 'scope', 'target', 'cursor', 'limit']);
          assert.equal(body.cursor, null); assert.equal(body.limit, 100);
          const current = scopeState(body.scope);
          const source = current.synced ? access.get(current.category.id) : current;
          const selected = source.overrides.get(`${body.target.kind}:${body.target.id}`);
          return {kind: 'overwrites', scope: body.scope, scope_revision: current.revision, category: current.category, synced: current.synced,
            legacy_minimum_role: null, rows: selected ? [structuredClone(selected)] : [], next_cursor: null,
            policy_revision: String(policy), can_manage: true};
        }
        assert.equal(body.expected_policy_revision, String(policy));
        if (body.kind === 'set_overwrite') {
          if (denied === body.kind) throw Object.assign(new Error('denied'), {status: 403});
          validate(body, ['kind', 'operation_id', 'expected_policy_revision', 'scope_kind', 'scope_id', 'expected_scope_revision',
            'expected_category_revision', 'target', 'expected_overwrite_revision', 'value']);
          assert.match(body.operation_id, /^[a-f0-9]{64}$/);
          const current = access.get(body.scope_id);
          assert.equal(body.expected_scope_revision, current.revision, 'must use administration scope revision, not content revision');
          const kind = groups.some(row => row.channel_group_id === `channel_group05_${body.scope_id}`) ? 'category' : 'channel';
          const category = scopeState({kind, id: body.scope_id}).category;
          assert.equal(body.expected_category_revision, current.synced ? category.revision : null);
          if (body.target.kind === 'role') assert.equal(body.target.revision, roles.find(role => role.id === body.target.id).revision);
          if (current.synced) current.overrides = structuredClone(access.get(category.id).overrides);
          const key = `${body.target.kind}:${body.target.id}`, existing = current.overrides.get(key);
          assert.equal(body.expected_overwrite_revision, existing?.revision ?? null);
          if (body.value) current.overrides.set(key, {target: body.target, value: body.value, revision: String(BigInt(existing?.revision ?? '0') + 1n)});
          else current.overrides.delete(key);
          current.revision = String(BigInt(current.revision) + 1n); current.synced = false;
          writes.push(structuredClone(body));
          return {kind: 'saved', operation_id:body.operation_id, policy_revision: String(++policy)};
        }
        assert.equal(Object.hasOwn(body.role, 'icon_rgba'), false, 'The host rejects the obsolete role icon field');
        const role = roles.find(role => role.id === body.role.id);
        if (body.kind === 'create_role') {
          assert.equal(role, undefined);
          assert.equal(body.role.revision, '1');
          assert.equal(body.role.position, 0, 'creation must request native insertion above everyone');
          // The host renumbers existing roles and increments each changed revision.
          const ordered = roles.filter(role => ['custom', 'bot'].includes(role.kind)).sort((a, b) => a.position - b.position);
          for (const [index, existing] of ordered.entries()) {
            if (existing.position !== index + 2) {
              existing.position = index + 2;
              existing.revision = String(BigInt(existing.revision) + 1n);
            }
          }
          roles.push({...structuredClone(body.role), position: 1});
        } else {
          assert.equal(body.expected_role_revision, role.revision);
          assert.equal(body.role.revision, String(BigInt(role.revision) + 1n));
          Object.assign(role, body.role);
        }
        writes.push(structuredClone(body));
        return {kind: 'saved', operation_id:body.operation_id, policy_revision: String(++policy)};
      }
    },
    asset: {
      async roleIconImages(body) {
        assert.deepEqual(body.crop, {x: 0.5, y: 0.5, zoom: 1});
        // Opaque converter result; the live test verifies the actual native format.
        return {icon_image: body.content_base64};
      },
      async channelIconImages(body) {
        writes.push({kind: 'upload', ...body});
        if (body.settings) await api.channel.settings({...body.settings, icon: `attachment05_${body.operation_id}`, icon_still: null});
        return {attachment_id: body.operation_id, still: null, settings_saved: !!body.settings};
      },
      async get(body) {assert.equal(body.kind, 'emojis'); return {rows: structuredClone(emojis), next: null};},
      async communityEmojis(body) {
        const entry = {id: `ce_${id(emojis.length + 1).slice(-28)}`, name: body.name};
        emojis.push(entry); writes.push({kind: 'emoji', ...body}); return {id: entry.id};
      }
    }};
  const progressStates = [];
  const client = {communityId: id(1), authorId: id(3), channelId: id(11), ...api,
    command: {request: async body => {
      assert.equal(body.kind, 'write');
      assert.equal(body.action.kind, 'viewer_state');
      assert.equal(body.action.viewer, id(21));
      assert.equal(body.action.post_id, id(22));
      assert.match(body.action.revision, /^[a-f0-9]{64}$/);
      assert.equal(body.action.interaction, null, 'progress must not consume the interaction response');
      assert.ok(Object.keys(body.action.values).length <= 64);
      if (progressStates.length) assert.ok(body.action.version > progressStates.at(-1).version);
      progressStates.push(structuredClone(body.action));
      return {id: body.operation_id};
    }}};
  const module = new CommunityBuilderModule(file, new URL('./uploads/', file));
  const context = options => ({client, channelId: id(11), options, id: id(20), userId: id(21), source: {post_id: id(22), revision: tree.revision}, expiresAt: Date.now() + 60000,
    update: async value => {tree = updateTree(tree, value);}});
  const open = () => module.manage({client, replyPrivate: async value => {tree = embedTree(value.embedHtml);}});
  await open();
  return {module, file, client, ...api, groups, channels, roles, rules, settings, anonymous, access, writes, calls, progressStates, context, open, tree: () => tree,
    deny: kind => {denied = kind;}, status: () => JSON.stringify(tree),
    save: value => writeFile(file, JSON.stringify(value)), close: () => rm(directory, {force: true, recursive: true})};
}
