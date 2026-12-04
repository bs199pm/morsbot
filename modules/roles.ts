import {SlashCommand, RequiresPermissions, Actions} from '@pulchra/standard-library/commands';
import type {CommandContext, CommandClient, InteractionContext} from './command-context.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {ChannelDirectory} from './shared/channel-selector/directory.js';
import {RolesSettingsEmbed} from './roles/settings.embed.js';
import {RolePickerEmbed} from './roles/picker.embed.js';
import {RoleNoticeEmbed} from './roles/notice.embed.js';

type Choice = {role: string; description: string};
type Group = {id: string; title: string; description: string; type: 'any' | 'unique' | 'permanent'; roles: Choice[]};
type Published = {channelId: string; postId: string; version: string};
type State = {enabled: boolean; channelId: string; posts: Record<string, Published>};
type Role = {id: string; name: string; kind: string; revision: string};
type Assignment = {role_id: string; revision: string};
type Member = {id: string; state: string; assignments: Assignment[]; can_assign_roles: boolean};
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);
const hash = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))), byte => byte.toString(16).padStart(2, '0')).join('');
const roleName = (name: string) => name.replace(/^@/, '').trim();
const text = (value: unknown, max: number, label: string, empty = false) => {
  if (value === undefined && empty) return '';
  if (typeof value !== 'string' || (!empty && !value.trim()) || new TextEncoder().encode(value).length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new Error(`Enter ${label} of up to ${max} bytes.`);
  return value.trim();
};

export async function parseReactionRoles(raw: unknown): Promise<Group[]> {
  if (!Array.isArray(raw) || raw.length > 20) throw new Error('reaction_roles.json must contain an array of up to 20 groups.');
  const groups: Group[] = [];
  for (const [index, value] of raw.entries()) {
    if (!value || typeof value !== 'object') throw new Error('Invalid reaction role group.');
    const id = value.id ?? await hash(['role-group', index, value.title]);
    if (!validId(id) || groups.some(group => group.id === id)) throw new Error('Group IDs must be unique.');
    groups.push(validateGroup({...value, id}));
  }
  return groups;
}
function validateGroup(group: Group): Group {
  const title = text(group.title, 120, 'a group title'), description = text(group.description, 1000, 'a description', true);
  if (!['any', 'unique', 'permanent'].includes(group.type)) throw new Error('Choose a valid selection behavior.');
  if (!Array.isArray(group.roles) || group.roles.length > 12) throw new Error('Each group supports up to 12 role buttons.');
  const roles = group.roles.map(row => {
    if (!row || typeof row !== 'object') throw new Error('Invalid role button.');
    return {role: text(row.role, 128, 'a role name'), description: text(row.description, 128, 'a button description')};
  });
  if (roles.some(row => !roleName(row.role)) || new Set(roles.map(row => roleName(row.role))).size !== roles.length) throw new Error('Use a distinct role name for each button.');
  return {...group, title, description, roles};
}

export class RolesModule {
  private channelDirectory = new ChannelDirectory();
  // The editable JSON is shared, so serialize edits and clicks across channels.
  private pending: Promise<void> = Promise.resolve();
  constructor(private readonly configFile: URL, private readonly directory: URL) {}
  invalidateChannels(client: Pick<CommandClient, 'communityId'>) {this.channelDirectory.invalidate(client);}
  private async locked(work: () => Promise<void>) {
    const next = this.pending.catch(() => {}).then(work);
    this.pending = next;
    await next;
  }
  private file(client: CommandClient) {
    if (!validId(client.communityId)) throw new Error('Invalid roles community.');
    return new URL(`${client.communityId}.json`, this.directory);
  }
  private async state(client: CommandClient): Promise<State> {
    const saved = await readJson(this.file(client)) as State | undefined;
    if (saved?.enabled !== undefined && typeof saved.enabled !== 'boolean') throw new Error('Invalid reaction roles enabled setting.');
    // Preserve the existing always-enabled behavior until an admin changes it.
    return saved ? {...saved, enabled: saved.enabled ?? true} : {enabled: true, channelId: '', posts: {}};
  }
  private validate(group: Group): Group {
    return validateGroup(group);
  }
  private async groups(): Promise<Group[]> {
    return parseReactionRoles(await readJson(this.configFile));
  }
  private async card(client: CommandClient, selected = '', notice = '', draft?: Group) {
    const groups = await this.groups(), state = await this.state(client);
    const group = draft ?? groups.find(group => group.id === selected);
    const canPost = !group && validId(state.channelId) && await client.permission.can('sendEmbed', {channelId: state.channelId});
    const postingNotice = !group && state.channelId && !canPost
      ? 'Channel saved. Morsbot needs View channels, Send messages and Share media in this channel before publishing.' : '';
    return renderEmbed(RolesSettingsEmbed, {...(group ? {script: undefined} : await this.channelDirectory.data(client, state.channelId)), channelId: state.channelId,
      canPublish: state.enabled && canPost,
      enabled: state.enabled, revision: await hash([groups, state.channelId, state.enabled]), group: group?.id ?? '', title: group?.title ?? '', description: group?.description ?? '', type: group?.type ?? 'any',
      groups: groups.length ? groups.map(group => ({value: group.id, label: group.title})) : [{value: 'none', label: 'No groups yet'}],
      rows: group?.roles.map((row, index) => ({...row, index})) ?? [], notice: postingNotice || notice});
  }
  private async picker(group: Group, preview = false, roles: Role[] = []) {
    return renderEmbed(RolePickerEmbed, {group: group.id, version: await hash(group), title: group.title, description: group.description,
      rows: group.roles.map((row, index) => {
        const matches = roles.filter(role => role.name === roleName(row.role));
        return {...row, index, roleId: matches.length === 1 && matches[0].kind === 'custom' ? matches[0].id : ''};
      }), preview, type: group.type,
      hint: group.type === 'any' ? 'Click to add or remove roles. You can choose several.' : group.type === 'unique' ? 'Choose one role. Click again to remove it, or another to switch.' : 'Choose one role once. Ask an admin for later changes.'});
  }
  private draft(saved: Group, options: InteractionContext['options']): Group {
    const count = options.row_count;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 12) throw new Error('Reopen the group before editing.');
    return {...saved, title: String(options.title ?? ''), description: String(options.description ?? ''), type: options.type as Group['type'],
      roles: Array.from({length: count}, (_, index) => ({role: String(options[`role_${index}`] ?? ''), description: String(options[`label_${index}`] ?? '')}))};
  }

  @SlashCommand('roles', 'Manage reaction-role groups, channel and previews')
  @RequiresPermissions('administrator')
  @Actions('sendEmbed', 'replyPrivate')
  async manage(context: CommandContext) {
    await context.replyPrivate({text: 'Reaction roles.', embedHtml: await this.card(context.client)});
  }

  async update(context: InteractionContext) {
    await this.locked(async () => {
      const notice = (message: string) => context.update([{target: 'notice', text: message}]);
      // Native validates the admin-only action against the original private card.
      const groups = await this.groups(), state = await this.state(context.client), {step} = context.options;
      if (step === 'overview') {await context.update(await this.card(context.client)); return;}
      if (step === 'open') {await context.update(await this.card(context.client, String(context.options.group_choice))); return;}
      if (context.options.revision !== await hash([groups, state.channelId, state.enabled])) {await notice('Settings changed. Reopen /roles before editing.'); return;}
      let selected = String(context.options.group_id ?? ''), message = '';
      try {
        if (step === 'toggle') {
          if (typeof context.options.enabled !== 'boolean') throw new Error('Choose Enabled or Disabled.');
          state.enabled = context.options.enabled;
          await writeJson(this.file(context.client), state);
          message = state.enabled ? 'Reaction roles enabled.' : 'Reaction roles disabled.';
        } else if (step === 'new') {
          if (groups.length >= 20) throw new Error('You can have up to 20 groups.');
          const group: Group = {id: await hash(crypto.randomUUID()), title: 'New group', description: '', type: 'any', roles: []};
          groups.push(group); selected = group.id;
          await writeJson(this.configFile, groups); message = 'Group created. Add its role buttons below.';
        } else if (step === 'channel') {
          const channel = await this.channelDirectory.resolve(context.client, context.options);
          if (!validId(channel)) throw new Error('Choose a channel before saving.');
          state.channelId = channel;
          await writeJson(this.file(context.client), state); message = 'Channel saved. Publish all groups to apply it.';
        } else if (step === 'publish') {
          await this.publish(context, groups, state); message = 'Published one role picker per group.';
        } else {
          const index = groups.findIndex(group => group.id === selected);
          if (index < 0) throw new Error('That group no longer exists. Reopen /roles.');
          if (step === 'delete') {
            groups.splice(index, 1); await writeJson(this.configFile, groups); selected = ''; message = 'Group deleted. Publish to remove its old picker.';
          } else if (['save', 'preview', 'add_role', 'remove_role'].includes(String(step))) {
            const draft = this.draft(groups[index], context.options);
            if (step === 'add_role') {
              if (draft.roles.length >= 12) throw new Error('Each group supports up to 12 role buttons.');
              draft.roles.push({role: '', description: ''});
            } else if (step === 'remove_role') {
              const row = context.options.index;
              if (typeof row !== 'number' || !Number.isInteger(row) || row < 0 || row >= draft.roles.length) throw new Error('Choose a role button to remove.');
              draft.roles.splice(row, 1);
            } else {
              const valid = this.validate(draft);
              if (step === 'preview') {await context.replyPrivate({embedHtml: await this.picker(valid, true)}); return;}
              groups[index] = valid; await writeJson(this.configFile, groups); message = 'Group saved. Publish to update its picker.';
            }
            if (step === 'add_role' || step === 'remove_role') {await context.update(await this.card(context.client, selected, 'Unsaved edits. Click Save group when ready.', draft)); return;}
          } else return;
        }
      } catch (error) {await notice(error instanceof Error ? error.message : 'Could not update roles. Try again.'); return;}
      await context.update(await this.card(context.client, selected, message));
    });
  }
  private async postRevision(client: CommandClient, post: Published) {
    const result = await client.community.query({kind:'posts',args:{channel_id:`channel05_${post.channelId}`,post_id:`post05_${post.postId}`}}) as
      {kind:string;args:{value:{rows:{post_id:string; channel_id:string; revision:string}[]}}};
    if(result.kind!=='posts'||!Array.isArray(result.args?.value?.rows))throw Error('Could not read the published role picker.');
    const row=result.args.value.rows.find(row=>row.post_id===`post05_${post.postId}` && row.channel_id===`channel05_${post.channelId}`);
    return row ? Number(row.revision) : null;
  }
  private async publish(context: InteractionContext, groups: Group[], state: State) {
    const client = context.client;
    if (!state.enabled) throw new Error('Enable reaction roles before publishing.');
    if (!validId(state.channelId)) throw new Error('Save a role picker channel before publishing.');
    if (!await client.permission.can('sendEmbed', {channelId: state.channelId})) throw new Error('Morsbot needs View channels, Send messages and Share media in the saved channel before publishing.');
    const html = new Map<string, string>();
    const roles = await client.permission.admin({kind: 'list_roles'}) as {kind: string; rows: Role[]};
    if (roles.kind !== 'roles' || !Array.isArray(roles.rows)) throw new Error('Could not read roles for the pickers.');
    for (const group of groups) {
      if (!group.roles.length) throw new Error(`Add at least one role button to “${group.title}” before publishing.`);
      html.set(group.id, await this.picker(group, false, roles.rows));
    }
    // Persist each receipt so another publish updates it, including after restart.
    for (const [id, post] of Object.entries(state.posts)) {
      if (groups.some(group => group.id === id) && post.channelId === state.channelId) continue;
      const revision = await this.postRevision(client, post);
      if (revision !== null) await client.message.delete(post.postId, revision, {channelId: post.channelId, operationId: await hash([context.id, 'delete', id])});
      delete state.posts[id]; await writeJson(this.file(client), state);
    }
    for (const group of groups) {
      // Include template and styling changes when deciding whether to refresh a post.
      const version = await hash(html.get(group.id)!), post = state.posts[group.id];
      const revision = post ? await this.postRevision(client, post) : null;
      if (post && revision !== null) {
        if (post.version === version) continue;
        await client.message.edit(post.postId, revision, {embedHtml: html.get(group.id)!}, {channelId: state.channelId, operationId: await hash([context.id, 'edit', group.id])});
        post.version = version;
      } else {
        const result = await client.message.sendEmbed(html.get(group.id)!, {channelId: state.channelId, operationId: await hash([context.id, 'send', group.id])});
        if (!validId(result.id)) throw new Error('Invalid role picker receipt.');
        state.posts[group.id] = {postId: result.id, channelId: state.channelId, version};
      }
      await writeJson(this.file(client), state);
    }
  }
  private async member(client: CommandClient, user: string): Promise<Member> {
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const result = await client.permission.admin({kind: 'list_members', filter: {search: user, role_id: null, state: 'active'}, cursor, limit: 100}) as
        {kind: string; rows: Member[]; next_cursor: string | null};
      if (result.kind !== 'members' || !Array.isArray(result.rows)) throw new Error('Could not read your roles.');
      const member = result.rows.find(member => member.id === user && member.state === 'active');
      if (member) return member;
      cursor = result.next_cursor;
      if (cursor && seen.has(cursor)) throw new Error('Member pagination did not advance.');
      if (cursor) seen.add(cursor);
    } while (cursor);
    throw new Error('Your active community membership could not be found.');
  }
  async pick(context: InteractionContext) {
    await this.locked(async () => {
      const client = context.client, state = await this.state(client);
      const reply = async (message: string) => context.replyPrivate({embedHtml: await renderEmbed(RoleNoticeEmbed, {message})});
      if (!state.enabled) {await reply('Reaction roles are currently disabled.'); return;}
      const group = (await this.groups()).find(group => group.id === context.options.group_id);
      const post = group && state.posts[group.id];
      if (!group || !post || post.postId !== context.source.post_id || post.channelId !== context.channelId || context.options.version !== await hash(group)) {
        await reply('This picker has changed. Ask an admin to publish the current groups.'); return;
      }
      const index = context.options.index;
      if (typeof index !== 'number' || !Number.isInteger(index) || !group.roles[index]) return;
      try {
        const roles = await client.permission.admin({kind: 'list_roles'}) as {kind: string; rows: Role[]; policy_revision: string};
        if (roles.kind !== 'roles' || !Array.isArray(roles.rows)) throw new Error('Roles are unavailable.');
        const matches = roles.rows.filter(role => role.name === roleName(group.roles[index].role));
        // Missing or ambiguous names never create a role or change membership.
        if (matches.length !== 1 || matches[0].kind !== 'custom') {await context.update([]); return;}
        const selected = matches[0], member = await this.member(client, context.userId);
        const groupNames = new Set(group.roles.map(choice => roleName(choice.role)));
        const groupRoles = roles.rows.filter(role => role.kind === 'custom' && groupNames.has(role.name));
        const held = member.assignments.filter(assignment => groupRoles.some(role => role.id === assignment.role_id));
        if (group.type === 'permanent' && held.length) {await reply('You already chose a role in this group. Ask an admin for changes.'); return;}
        if (!member.can_assign_roles) {
          throw new Error('The bot is not authorized to assign roles. Ask an admin to check its Assign roles permission and access.');
        }
        let policy = roles.policy_revision;
        const mutate = async (role: Role, assignment?: Assignment) => {
          const operation = {kind: assignment ? 'unassign_role' : 'assign_role', operation_id: await hash([context.id, role.id, assignment ? 'remove' : 'add']),
            expected_policy_revision: policy, role_id: role.id, member_id: context.userId, expected_role_revision: role.revision,
            ...(assignment ? {expected_assignment_revision: assignment.revision} : {})};
          const result = await client.permission.admin(operation) as {kind: string; policy_revision: string; code?: string};
          if (result.kind !== 'saved') throw new Error(`Role change was not completed (${result.code ?? result.kind}). Try again or ask an admin.`);
          policy = result.policy_revision;
        };
        const existing = held.find(assignment => assignment.role_id === selected.id);
        if (existing) {await mutate(selected, existing); await context.update([]); return;}
        if (group.type === 'unique') for (const assignment of held) {
          if (assignment.role_id !== selected.id) await mutate(groupRoles.find(role => role.id === assignment.role_id)!, assignment);
        }
        if (!existing) await mutate(selected);
        await context.update([]);
      } catch (error) {await reply(error instanceof Error ? error.message : 'Could not change your roles.');}
    });
  }
}
