import {createCommunityQueue} from './shared/community-queue.js';
import {SlashCommand, RequiresPermissions, Actions, permissionMask} from '@pulchra/standard-library/commands';
import type {CommandClient, CommandContext, InteractionContext} from './command-context.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {LevelsModule} from './levels.js';
import {CategoryDirectory} from './shared/category-selector/directory.js';
import {ChannelDirectory} from './shared/channel-selector/directory.js';
import {type VoicePage, voiceUser, voiceDevice, voiceId, voiceTime} from './shared/voice.js';
import {StatsSettingsEmbed, statsSettingsScript} from './stats/settings.embed.js';
import {TopYapperEmbed} from './stats/award.embed.js';

const DAY = 86400000, INTERVAL = 300000;
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && !/^0+$/.test(v);
const whole = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const randomId = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
const keys = ['dau', 'messages', 'yapper'] as const;
type NativeCommand = {kind: string; args: Record<string, unknown>};
type Award = {day: number; userId: string; messages: number; xp: number; credited?: number; channelId: string; operationId: string};
type State = {version: 1; enabled: boolean; category: string; channel: string; revision: number; since: number; day: number;
  active: Record<string, true>; messages: Record<string, number>; seen: Record<string, true>; wins: Record<string, number>;
  slots: Partial<Record<typeof keys[number], {id: string; create: NativeCommand | null}>>; pending: Award[]};
type ChannelRow = {channel_id: string; channel_group_id: string | null; name: string; description: string | null;
  nsfw: boolean; minimum_role: string; revision: string; position: string};
type Runtime = {timer?: ReturnType<typeof setTimeout>};
type RoleTarget = {kind: 'role'; id: string; revision: string};

export class StatsModule {
  private locked = createCommunityQueue();
  private categories = new CategoryDirectory();
  private channels = new ChannelDirectory();
  private runtimes = new Map<string, Runtime>();
  private voice = new Map<string, Map<string, Map<string, {user: string; call: string}>>>();
  private humans = new Map<string, {until: number; human: boolean}>();
  constructor(private readonly directory: URL, private readonly levels: Pick<LevelsModule, 'messageXp' | 'awardTopYapper'>, private readonly now: () => number = Date.now) {}

  invalidateChannels(client: Pick<CommandClient, 'communityId'>) {this.categories.invalidate(client); this.channels.invalidate(client);}
  private file(client: CommandClient) {
    if (!validId(client.communityId)) throw new Error('Invalid Stats community.');
    return new URL(`${client.communityId}/state.json`, this.directory);
  }
  private async read(client: CommandClient): Promise<State> {
    const state = await readJson(this.file(client)) as State | undefined;
    if (!state) return {version: 1, enabled: false, category: '', channel: '', revision: 0, since: this.now(), day: Math.floor(this.now() / DAY), active: {}, messages: {}, seen: {}, wins: {}, slots: {}, pending: []};
    // Configured installations were active before the toggle was introduced.
    if (state.enabled === undefined) state.enabled = !!(state.category && state.channel);
    if (state.wins === undefined) state.wins = {};
    if (state.version !== 1 || typeof state.enabled !== 'boolean' || ![state.category, state.channel].every(v => v === '' || validId(v)) ||
      ![state.revision, state.since, state.day].every(whole) || !state.active || !state.messages || !state.seen || !state.slots || !Array.isArray(state.pending) ||
      Object.entries(state.active).some(([id, value]) => !validId(id) || value !== true) ||
      Object.entries(state.messages).some(([id, count]) => !validId(id) || !whole(count)) ||
      !state.wins || Object.entries(state.wins).some(([id, count]) => !validId(id) || !whole(count)) ||
      Object.entries(state.seen).some(([id, value]) => !validId(id) || value !== true) ||
      Object.values(state.slots).some(slot => !validId(slot.id) || slot.create !== null && (slot.create.kind !== 'create_channel' || slot.create.args.channel_id !== `channel05_${slot.id}`)) ||
      state.pending.some(a => ![a.day, a.messages, a.xp].every(whole) || a.credited !== undefined && !whole(a.credited) || ![a.userId, a.channelId, a.operationId].every(validId))) throw new Error('Invalid Stats state.');
    return state;
  }
  private save(client: CommandClient, state: State) {return writeJson(this.file(client), state);}
  private winner(state: State) {return Object.entries(state.messages).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];}
  private eligible(state: State, at: number) {return state.enabled && !!state.category && whole(at) && at >= state.since && Math.floor(at / DAY) === state.day && at <= this.now();}
  private async human(client: CommandClient, id: string) {
    if (!validId(id) || id === client.authorId) return false;
    const key = `${client.communityId}:${id}`, cached = this.humans.get(key);
    if (cached && cached.until > this.now()) return cached.human;
    const member = await client.member.get(id), human = member.state === 'active' && !member.roles.some(r => r.kind === 'bot');
    if (this.humans.size > 10000) this.humans.clear();
    this.humans.set(key, {until: this.now() + 30000, human}); return human;
  }
  private async rollover(client: CommandClient, state: State) {
    const day = Math.floor(this.now() / DAY);
    if (day <= state.day) return;
    const winner = this.winner(state);
    if (state.enabled && winner && state.channel) {
      state.pending.push({day: state.day, userId: winner[0], messages: winner[1],
        xp: Math.floor(winner[1] * await this.levels.messageXp(client) / 2), channelId: state.channel, operationId: randomId()});
      state.wins[winner[0]] = (state.wins[winner[0]] ?? 0) + 1;
    }
    state.day = day; state.active = {}; state.messages = {}; state.seen = {};
    await this.save(client, state);
  }
  private awardHtml(award: Award, preview = false) {
    return renderEmbed(TopYapperEmbed, {memberId: award.userId, messages: award.messages.toLocaleString('en-US'),
      xp: (award.credited ?? award.xp).toLocaleString('en-US'),
      date: new Date(award.day * DAY).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'}), preview});
  }
  async leaderboardEntries(client: CommandClient) {
    let entries: {id: string; score: number; value: string}[] = [];
    await this.locked(client.communityId, async () => {
      const state = await this.read(client);
      if (state.enabled) await this.rollover(client, state);
      entries = Object.entries(state.wins).filter(([id, wins]) => id !== client.authorId && wins > 0)
        .map(([id, wins]) => ({id, score: wins, value: `${wins.toLocaleString('en-US')} ${wins === 1 ? 'win' : 'wins'}`}));
    });
    return {entries};
  }
  private async deliver(client: CommandClient, state: State) {
    while (state.pending.length) {
      const award = state.pending[0];
      if (award.credited === undefined) {
        award.credited = await this.levels.awardTopYapper(client, award.day, award.userId, award.xp);
        await this.save(client, state);
      }
      await client.message.sendEmbed(await this.awardHtml(award), {channelId: award.channelId, operationId: award.operationId});
      state.pending.shift(); await this.save(client, state);
    }
  }
  private async card(client: CommandClient, notice = '') {
    const state = await this.read(client);
    const [category, channel] = await Promise.all([
      this.categories.data(client, state.category), this.channels.data(client, state.channel)
    ]);
    return renderEmbed(StatsSettingsEmbed, {enabled: state.enabled, categoryId: state.category, categoryChoice: category.choice, categoryDirectoryVersion: category.directoryVersion,
      categoryLabel: category.categoryLabel, channelId: state.channel, choice: channel.choice, directoryVersion: channel.directoryVersion,
      channelLabel: channel.channelLabel, revision: String(state.revision), notice,
      script: statsSettingsScript((await this.channels.load(client)).map(c => c.name), (await this.categories.load(client)).map(c => c.name))});
  }
  @SlashCommand('stats', 'Configure daily stats channels and preview the Top Yapper award')
  @RequiresPermissions('administrator')
  @Actions('sendEmbed', 'replyPrivate')
  async manage(context: CommandContext) {await context.replyPrivate({text: 'Stats settings.', embedHtml: await this.card(context.client)});}

  async update(context: InteractionContext) {
    await this.locked(context.client.communityId, async () => {
      const state = await this.read(context.client);
      if (context.options.step === 'preview') {
        const winner = state.day === Math.floor(this.now() / DAY) ? this.winner(state) : undefined;
        const messages = winner?.[1] ?? 100;
        await context.replyPrivate({embedHtml: await this.awardHtml({day: Math.floor(this.now() / DAY), userId: winner?.[0] ?? context.userId,
          messages, xp: Math.floor(messages * await this.levels.messageXp(context.client) / 2), channelId: '', operationId: ''}, true)}); return;
      }
      if (context.options.step !== 'save') return;
      let notice = '';
      try {
        if (context.options.revision !== String(state.revision)) throw new Error('Settings changed. Reopen /stats before saving.');
        const enabled = context.options.enabled;
        if (typeof enabled !== 'boolean') throw new Error('Choose whether Stats is enabled.');
        this.invalidateChannels(context.client);
        if (enabled) {
          const [category, channel] = await Promise.all([
            this.categories.resolve(context.client, context.options), this.channels.resolve(context.client, context.options)
          ]);
          if (typeof category !== 'string' || !(await this.categories.load(context.client)).some(c => c.id === category)) throw new Error('Choose an existing stats category.');
          if (typeof channel !== 'string' || !(await this.channels.load(context.client)).some(c => c.id === channel)) throw new Error('Choose an existing award channel.');
          if (!await context.client.permission.can('sendEmbed', {channelId: channel})) throw new Error('I need View channels, Send messages and Share media in the award channel.');
          await this.rollover(context.client, state);
          if (!state.enabled) state.since = this.now();
          Object.assign(state, {category, channel});
        }
        Object.assign(state, {enabled, revision: state.revision + 1});
        await this.save(context.client, state);
        notice = enabled ? 'Saved. Stats channels refresh within 5 minutes.' : 'Saved. Stats is disabled.';
      } catch (error) {notice = (error as Error).message;}
      await context.update(await this.card(context.client, notice));
    });
  }
  async onMessage(message: {id: string; channelId: string; authorId: string; createdAt?: number}, client: CommandClient) {
    if (![message.id, message.channelId, message.authorId].every(validId)) return;
    await this.locked(client.communityId, async () => {
      const state = await this.read(client); if (!state.enabled || !state.category) return;
      await this.rollover(client, state);
      if (message.createdAt === undefined || !this.eligible(state, message.createdAt) || state.seen[message.id] || !await this.human(client, message.authorId)) return;
      state.seen[message.id] = true; state.active[message.authorId] = true;
      state.messages[message.authorId] = (state.messages[message.authorId] ?? 0) + 1;
      await this.save(client, state);
    });
  }
  async tracksReactions(client: CommandClient) {return (await this.read(client)).enabled;}
  async onReaction(event: {channelId: string; messageId: string}, client: CommandClient) {
    if (![event.channelId, event.messageId].every(validId)) return;
    await this.locked(client.communityId, async () => {
      const state = await this.read(client); if (!state.enabled || !state.category) return;
      await this.rollover(client, state);
      let cursor: string | null = null;
      const seen = new Set<string>();
      do {
        const result = await client.community.query({kind: 'reactions', args: {post_id: `post05_${event.messageId}`, channel_id: `channel05_${event.channelId}`, page: {cursor, limit: 100}}}) as
          {kind: string; args: {value: {rows: {post_id: string; profile_id: string; created_at_ms: string}[]; next_cursor: string | null}}};
        if (result.kind !== 'reactions' || !Array.isArray(result.args?.value?.rows)) throw new Error('Stats reactions unavailable.');
        for (const row of result.args.value.rows) {
          const user = row.profile_id.replace(/^profile05_/, '');
          if (row.post_id === `post05_${event.messageId}` && this.eligible(state, Number(row.created_at_ms)) && await this.human(client, user)) state.active[user] = true;
        }
        cursor = result.args.value.next_cursor;
        if (cursor && seen.has(cursor)) throw new Error('Stats reaction pagination did not advance.');
        if (cursor) seen.add(cursor);
      } while (cursor);
      await this.save(client, state);
    });
  }
  async onVoice(page: VoicePage, client: CommandClient) {
    await this.locked(client.communityId, async () => {
      let channels = this.voice.get(client.communityId);
      if (!channels) {channels = new Map(); this.voice.set(client.communityId, channels);}
      if (page.suspended) {channels.delete(page.channel_id); return;}
      const state = await this.read(client);
      if (state.enabled && state.category) await this.rollover(client, state);
      let present = channels.get(page.channel_id);
      if (page.resync_required || !present) {
        present = new Map(); channels.set(page.channel_id, present);
        if (page.active_call) for (const member of page.active_call.participant_states) {
          const user = voiceUser(member.participant), call = voiceId(page.active_call.call_id, 'call_');
          if (await this.human(client, user)) present.set(`${call}:${user}:${voiceDevice(member.participant)}`, {user, call});
        }
        // A resync snapshot can be newer than its accompanying changes.
      } else for (const change of page.changes) {
        const call = voiceId(change.call_id, 'call_');
        if (change.participant) {
          const user = voiceUser(change.participant), key = `${call}:${user}:${voiceDevice(change.participant)}`;
          if (await this.human(client, user)) {
            if (this.eligible(state, voiceTime(change.occurred_at_ms))) state.active[user] = true;
            if (['call.started', 'participant.joined'].includes(change.type)) present.set(key, {user, call});
          }
          if (change.type === 'participant.left') present.delete(key);
        }
        if (change.type === 'call.ended') for (const [key, session] of present) if (session.call === call) present.delete(key);
      }
      if (!state.enabled || !state.category) return;
      for (const {user} of present.values()) state.active[user] = true;
      await this.save(client, state);
    });
  }
  private async channelRows(client: CommandClient) {
    const rows: ChannelRow[] = [], seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const result = await client.community.query({kind: 'channels', args: {page: {cursor, limit: 100}}}) as
        {kind: string; args: {value: {rows: ChannelRow[]; next_cursor?: string | null}}};
      if (result.kind !== 'channels' || !Array.isArray(result.args?.value?.rows)) throw new Error('Stats channels unavailable.');
      rows.push(...result.args.value.rows); cursor = result.args.value.next_cursor ?? null;
      if (cursor && seen.has(cursor)) throw new Error('Stats channel pagination did not advance.');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  private async restrictStatsChannel(client: CommandClient, channelId: string, target: RoleTarget) {
    const current = await client.permission.admin({kind: 'read_overwrites', scope: {kind: 'channel', id: channelId}, target, cursor: null, limit: 100}) as {
      kind: string; scope: {kind: string; id: string}; scope_revision: string; policy_revision: string; synced: boolean;
      category: {revision: string} | null; can_manage: boolean; next_cursor: string | null;
      rows: {target: RoleTarget; revision: string; value: {allow: string; deny: string}}[];
    };
    if (current.kind !== 'overwrites' || current.scope?.kind !== 'channel' || current.scope.id !== channelId ||
      !Array.isArray(current.rows) || current.rows.length > 1 || current.next_cursor ||
      current.rows.some(row => row.target?.kind !== target.kind || row.target.id !== target.id ||
        !/^\d+$/.test(row.value?.allow) || !/^\d+$/.test(row.value?.deny))) throw new Error('Stats channel permissions unavailable.');
    const existing = current.rows[0];
    const blocked = BigInt(permissionMask(['openChannel', 'sendMessages']));
    const value = {allow: String(BigInt(existing?.value.allow ?? '0') & ~blocked), deny: String(BigInt(existing?.value.deny ?? '0') | blocked)};
    if (!current.synced && existing?.value.allow === value.allow && existing.value.deny === value.deny) return;
    if (!current.can_manage) throw new Error('Stats needs Manage channel overrides to block opening and sending in its channels.');
    const result = await client.permission.admin({kind: 'set_overwrite', operation_id: randomId(), expected_policy_revision: current.policy_revision,
      scope_id: channelId, expected_scope_revision: current.scope_revision, expected_category_revision: current.synced ? current.category?.revision ?? null : null,
      target, expected_overwrite_revision: existing?.revision ?? null, expected_value: existing?.value ?? null,
      expected_synced: current.synced, value}) as {kind: string};
    if (result.kind !== 'saved') throw new Error('Stats channel permissions were not confirmed.');
  }
  private async syncChannels(client: CommandClient, state: State) {
    this.categories.invalidate(client);
    if (!(await this.categories.load(client)).some(c => c.id === state.category)) throw new Error('Stats category unavailable. Select a category in /stats.');
    const roles = await client.permission.admin({kind: 'list_roles'}) as {kind: string; rows: {id: string; kind: string; revision: string}[]};
    const everyone = roles.kind === 'roles' && Array.isArray(roles.rows) ? roles.rows.filter(role => role.kind === 'everyone') : [];
    if (everyone.length !== 1 || everyone[0].id !== 'protected:1' || !/^\d+$/.test(everyone[0].revision)) throw new Error('Stats could not find the everyone role.');
    const target: RoleTarget = {kind: 'role', id: everyone[0].id, revision: everyone[0].revision};
    const winner = this.winner(state);
    let name = winner ? (await client.member.getName(winner[0])).replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() || 'Member' : 'None';
    while (new TextEncoder().encode(`Top Yapper: ${name}`).length > 100) name = [...name].slice(0, -1).join('');
    const names = [`DAU: ${Object.keys(state.active).length}`, `Messages: ${Object.values(state.messages).reduce((a, b) => a + b, 0)}`, `Top Yapper: ${name}`];
    let rows = await this.channelRows(client);
    const permissionErrors: string[] = [];
    for (const [index, key] of keys.entries()) {
      let slot = state.slots[key], row = slot && rows.find(c => c.channel_id === `channel05_${slot!.id}`);
      if (!row) {
        if (!slot?.create) {
          const id = randomId();
          slot = state.slots[key] = {id, create: {kind: 'create_channel', args: {operation_id: `op05_${randomId()}`, channel_id: `channel05_${id}`,
            channel_group_id: `channel_group05_${state.category}`, name: names[index], description: 'Daily stats · resets at midnight UTC', nsfw: false, minimum_role: 'member'}}};
          await this.save(client, state);
        }
        const result = await client.community.command(slot.create!) as {kind: string; args?: {receipt?: {channel_id: string; operation_id: string}}};
        const receipt = result.args?.receipt;
        if (result.kind !== 'committed' || !receipt || receipt.operation_id !== slot.create!.args.operation_id ||
          !/^channel05_[a-f0-9]{64}$/.test(receipt.channel_id)) throw new Error('Stats channel creation was not confirmed.');
        slot.id = receipt.channel_id.slice(10);
        slot.create = null;
        await this.save(client, state);
        rows = await this.channelRows(client); row = rows.find(c => c.channel_id === `channel05_${slot!.id}`);
        if (!row) throw new Error('Created stats channel is not visible yet.');
      }
      if (slot!.create) {slot!.create = null; await this.save(client, state);}
      if (row.channel_group_id !== `channel_group05_${state.category}` || row.position !== String(index)) {
        const result = await client.community.command({kind: 'set_channel_placement', args: {operation_id: `op05_${randomId()}`, channel_id: row.channel_id,
          expected_revision: row.revision, channel_group_id: `channel_group05_${state.category}`, position: String(index)}}) as {kind: string};
        if (result.kind !== 'committed') throw new Error('Stats channel placement was not confirmed.');
        rows = await this.channelRows(client); row = rows.find(c => c.channel_id === `channel05_${slot!.id}`)!;
        if (!row) throw new Error('Stats channel disappeared during update.');
      }
      const settings = await client.channel.settings({kind: 'read', channel_ids: [row.channel_id]}) as {kind: string; rows: Record<string, unknown>[]};
      const current = settings.rows?.find(s => s.channel_id === row!.channel_id);
      if (settings.kind !== 'settings' || !current) throw new Error('Stats channel settings unavailable.');
      if (row.name !== names[index] || current.calling_enabled !== false) {
        const result = await client.channel.settings({kind: 'save', operation_id: `op05_${randomId()}`, channel_id: row.channel_id, expected_revision: row.revision,
          name: names[index], description: row.description, nsfw: row.nsfw, minimum_role: row.minimum_role, icon: current.icon, icon_still: current.icon_still,
          calling_enabled: false, nsfw_message: current.nsfw_message, mention_color: current.mention_color}) as {kind: string};
        if (result.kind !== 'saved') throw new Error('Stats channel settings were not confirmed.');
      }
      try {
        await this.restrictStatsChannel(client, slot!.id, target);
      } catch (error) {
        permissionErrors.push(`${names[index]} (${error instanceof Error ? error.message : String(error)})`);
      }
    }
    if (permissionErrors.length) throw new Error(`Counters refreshed. Check channel permissions for ${permissionErrors.join(', ')}.`);
  }
  async tick(client: CommandClient) {
    await this.locked(client.communityId, async () => {
      const state = await this.read(client); if (!state.enabled || !state.category) return;
      await this.rollover(client, state);
      for (const sessions of this.voice.get(client.communityId)?.values() ?? []) for (const {user} of sessions.values()) if (await this.human(client, user)) state.active[user] = true;
      await this.save(client, state);
      try {await this.syncChannels(client, state);} finally {await this.deliver(client, state);}
    });
  }
  async start(client: CommandClient, {signal, log = () => {}}: {signal?: AbortSignal; log?: (message: string) => void} = {}) {
    clearTimeout(this.runtimes.get(client.communityId)?.timer);
    const runtime: Runtime = {}; this.runtimes.set(client.communityId, runtime);
    const running = () => !signal?.aborted && this.runtimes.get(client.communityId) === runtime;
    const run = async () => {
      if (!running()) return;
      let failed = false;
      try {await this.tick(client);} catch (error) {failed = true; log(`Stats update failed; retrying: ${(error as Error).message}`);}
      if (running()) {
        runtime.timer = setTimeout(() => void run(), Math.min(failed ? 30000 : INTERVAL, INTERVAL - this.now() % INTERVAL));
        (runtime.timer as unknown as {unref?: () => void}).unref?.();
      }
    };
    signal?.addEventListener('abort', () => {
      clearTimeout(runtime.timer);
      if (this.runtimes.get(client.communityId) === runtime) {this.runtimes.delete(client.communityId); this.voice.delete(client.communityId);}
    }, {once: true});
    await run();
  }
}
