import {randomBytes} from 'node:crypto';
import {SlashCommand, RequiresPermissions, Actions} from '@pulchra/standard-library/commands';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import type {CommandClient, CommandContext, InteractionContext} from './command-context.js';
import {createCommunityQueue} from './shared/community-queue.js';
import {RoleDirectory} from './shared/role-selector/directory.js';
import {renderEmbed} from './shared/render-card.js';
import {NewUserSettingsEmbed} from './new-user/settings.embed.js';
import {moduleEnabled} from './global-controls.js';

const DAY = 86_400_000;
type State = {enabled: boolean; since: number; days: number; roleId: string; revision: number; granted: Record<string,string>};
type Role = {id: string; revision: string; members: string[]};
type MemberPage = {rows: {id: string; isBot: boolean; joinedAtMs: number | null}[]; next_cursor: string | null};
type Runtime = {run: () => Promise<void>; active:boolean; timer?: NodeJS.Timeout; due?: number};

export class NewUserModule {
  private directory = new RoleDirectory(true);
  private locked = createCommunityQueue();
  private runtimes = new Map<string,Runtime>();
  constructor(private readonly root: URL, private readonly now = Date.now) {}

  private file(client: CommandClient) {
    if (!/^[a-f0-9]{64}$/.test(client.communityId)) throw Error('Invalid community.');
    return new URL(client.communityId + '.json', this.root);
  }
  private async state(client: CommandClient): Promise<State> {
    return (await readJson(this.file(client)) as State | undefined) ??
      {enabled:false, since:0, days:7, roleId:'', revision:0, granted:{}};
  }
  private async card(client: CommandClient, state: State, notice = '') {
    const picker = await this.directory.data(client, state.roleId);
    return renderEmbed(NewUserSettingsEmbed, {...picker, enabled:state.enabled, days:state.days,
      roleId:state.roleId, revision:String(state.revision), notice});
  }
  @SlashCommand('new_user', 'Manage the temporary role for new community members')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  async show(context: CommandContext) {
    this.directory.invalidate(context.client);
    await context.replyPrivate({text:'New user settings.',embedHtml: await this.card(context.client, await this.state(context.client))});
  }
  async save(context: InteractionContext) {
    const {client,options} = context;
    await this.locked(client.communityId, async () => {
      const state = await this.state(client);
      const respond = async (message: string) => {await context.update(await this.card(client,state,message));};
      if (options.revision !== String(state.revision)) return respond('Settings changed. Review them and save again.');
      const days = Number(options.days);
      if (typeof options.enabled !== 'boolean' || !Number.isInteger(days) || days < 1 || days > 3650)
        return respond('Choose a whole number of days from 1 to 3,650.');
      this.directory.invalidate(client);
      let roleId: string;
      try {roleId = String(await this.directory.resolve(client,options));}
      catch {return respond('The role list changed. Choose the role again.');}
      if (roleId && !(await this.directory.load(client)).some(role => role.id === roleId)) roleId = '';
      if (options.enabled && !roleId) return respond('Choose a role Morsbot can assign.');
      if (options.enabled && !state.enabled) state.since = this.now();
      Object.assign(state,{enabled:options.enabled,roleId,days,revision:state.revision+1});
      await writeJson(this.file(client),state);
      this.wake(client.communityId);
      await respond('Saved.');
    });
  }

  // Recheck on roster changes and at the first expiry, even in an idle community.
  controlsChanged() {
    for (const id of this.runtimes.keys()) this.wake(id);
  }
  communityChanged(id: string) {
    if (this.runtimes.get(id)?.active) this.wake(id);
  }
  private wake(id: string, delay = 0) {
    const runtime = this.runtimes.get(id);
    if (!runtime) return;
    delay = Math.min(Math.max(0,delay),2_147_483_647);
    const due = this.now() + delay;
    if (runtime.timer && runtime.due! <= due) return;
    clearTimeout(runtime.timer);
    runtime.due = due;
    runtime.timer = setTimeout(() => {runtime.timer = undefined; void runtime.run();},delay);
    runtime.timer.unref();
  }
  async start(client: CommandClient, {signal,log}: {signal: AbortSignal; log:(text:string)=>void}) {
    const id = client.communityId;
    if (signal.aborted || this.runtimes.has(id)) return;
    const run = async () => {
      try {
        await this.locked(id,async () => {
          if (signal.aborted || !moduleEnabled('new-user')) {runtime.active = false; return;}
          const next = await this.reconcile(client);
          if (next !== null) this.wake(id,next - this.now());
        });
      } catch (error) {
        if (signal.aborted) return;
        log('New user role update pending: ' + (error instanceof Error ? error.message : 'Role update failed.'));
        this.wake(id,60_000);
      }
    };
    const runtime: Runtime = {run,active:false};
    this.runtimes.set(id,runtime);
    signal.addEventListener('abort',() => {clearTimeout(runtime.timer); this.runtimes.delete(id);},{once:true});
    this.wake(id);
  }

  private async reconcile(client: CommandClient) {
    const state = await this.state(client);
    const active = state.enabled || Object.keys(state.granted).length > 0;
    const runtime = this.runtimes.get(client.communityId);
    if (runtime) runtime.active = active;
    if (!active) return null;
    const eligible = new Map<string,number>();
    let cursor: string | null = null;
    if (state.enabled) do {
      const page = await client.permission.admin({kind:'list_members',filter:{state:'active'},joinDates:true,cursor}) as MemberPage;
      for (const member of page.rows) {
        if (member.isBot || !member.joinedAtMs || member.joinedAtMs < state.since) continue;
        const expires = member.joinedAtMs + state.days * DAY;
        if (expires > this.now()) eligible.set(member.id,expires);
      }
      cursor = page.next_cursor;
    } while (cursor);
    const catalog = await client.permission.admin({kind:'list_roles',includeMembers:true}) as {rows:Role[]; policy_revision:string};
    const roles = new Map(catalog.rows.map(role => [role.id,role]));
    let revision = catalog.policy_revision;
    const change = async (kind:string, role:Role, member_id:string) => {
      const result = await client.permission.admin({kind,role_id:role.id,member_id,expected_policy_revision:revision,
        expected_role_revision:role.revision,operation_id:randomBytes(32).toString('hex')}) as {policy_revision:string};
      revision = result.policy_revision;
    };
    for (const [member,roleId] of Object.entries(state.granted)) {
      if (eligible.has(member) && roleId === state.roleId && roles.has(roleId)) continue;
      const role = roles.get(roleId);
      if (role?.members.includes(member)) await change('unassign_role',role,member);
      delete state.granted[member];
      await writeJson(this.file(client),state);
    }
    const role = roles.get(state.roleId);
    let next: number | null = null;
    if (role) for (const [member,expires] of eligible) {
      if (!role.members.includes(member)) {
        // Persist intent before sending so a restart can recover a committed grant.
        state.granted[member] = role.id;
        await writeJson(this.file(client),state);
        await change('assign_role',role,member);
      }
      if (state.granted[member]) next = Math.min(next ?? expires,expires);
    }
    return next;
  }
}
