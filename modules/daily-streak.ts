import {createCommunityQueue} from './shared/community-queue.js';
import {type VoicePage, voiceUser, voiceTime} from './shared/voice.js';
import {SlashCommand, RequiresPermissions, Actions, Option} from '@pulchra/standard-library/commands';
import type {CommandClient, CommandContext, InteractionContext} from './command-context.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {ChannelDirectory} from './shared/channel-selector/directory.js';
import {UserDirectory} from './shared/user-selector/directory.js';
import {DailyStreakSettingsEmbed} from './daily-streak/settings.embed.js';
import {DailyStreakLossEmbed} from './daily-streak/loss.embed.js';

const DAY = 86400000;
const lossDate = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'});
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && !/^0+$/.test(v);
const digest = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))), b => b.toString(16).padStart(2, '0')).join('');
type Member = {current: number; best: number; paused: boolean; active: number[]; protectedDay: number};
type Pending = {html: string; channelId: string; operationId: string};
type State = {version: 1; enabled: boolean; recordOnly: boolean; lossThreshold: number; channelId: string; revision: number; since: number; day: number; members: Record<string, Member>; pending: Pending[]};
type Runtime = {client: CommandClient; signal?: AbortSignal; log: (message: string) => void; timer?: ReturnType<typeof setTimeout>};

export class DailyStreakModule {
  private locked = createCommunityQueue();
  private channels = new ChannelDirectory();
  private users = new UserDirectory();
  private runtimes = new Map<string, Runtime>();
  constructor(private readonly directory: URL, private readonly now: () => number = Date.now) {}
  invalidateChannels(client: Pick<CommandClient, 'communityId'>) {this.channels.invalidate(client);}
  async leaderboardEntries(client: CommandClient) {
    let entries: {id: string; score: number; value: string}[] = [];
    await this.locked(client.communityId, async () => {
      const state = await this.read(client), day = state.day;
      await this.settle(client, state);
      if (state.day !== day) await this.save(client, state);
      entries = Object.entries(state.members).filter(([id, m]) => id !== client.authorId && m.current > 0)
        .map(([id, m]) => ({id, score: m.current, value: `${m.current.toLocaleString('en-US')} ${m.current === 1 ? 'day' : 'days'}`}));
    });
    return {entries};
  }
  private file(community: string) {
    if (!validId(community)) throw new Error('Invalid daily streak community.');
    return new URL(`${community}/state.json`, this.directory);
  }
  private async read(client: CommandClient): Promise<State> {
    const state = await readJson(this.file(client.communityId)) as State | undefined;
    if (state === undefined) return {version: 1, enabled: false, recordOnly: true, lossThreshold: 3, channelId: '', revision: 0, since: this.now(), day: Math.floor(this.now() / DAY), members: {}, pending: []};
    if (state.recordOnly === undefined) state.recordOnly = true;
    if (state.lossThreshold === undefined) state.lossThreshold = 3;
    if (state.version !== 1 || typeof state.enabled !== 'boolean' || typeof state.recordOnly !== 'boolean' || !Number.isSafeInteger(state.day) ||
        !Number.isSafeInteger(state.lossThreshold) || state.lossThreshold < 0 || state.lossThreshold > 1000000 ||
        !Number.isSafeInteger(state.since) || !Number.isSafeInteger(state.revision) || !(state.channelId === '' || validId(state.channelId)) ||
        !state.members || !Array.isArray(state.pending)) throw new Error('Invalid daily streak state.');
    for (const [id, m] of Object.entries(state.members)) {
      if (!validId(id) || !Number.isSafeInteger(m.current) || m.current < 0 || !Number.isSafeInteger(m.best) || m.best < 0 ||
          typeof m.paused !== 'boolean' || !Array.isArray(m.active) || !m.active.every(Number.isSafeInteger) || !Number.isSafeInteger(m.protectedDay)) throw new Error('Invalid daily streak member.');
    }
    return state;
  }
  private save(client: CommandClient, state: State) {return writeJson(this.file(client.communityId), state);}
  private member(state: State, id: string) {return state.members[id] ??= {current: 0, best: 0, paused: false, active: [], protectedDay: -1};}
  private mark(state: State, client: CommandClient, user: string, at: number) {
    const day = Math.floor(at / DAY);
    if (!state.enabled || !validId(user) || user === client.authorId || !Number.isSafeInteger(at) || at < state.since || at > this.now() || day < state.day) return;
    const member = this.member(state, user);
    if (!member.active.includes(day)) member.active.push(day);
  }
  private async settle(client: CommandClient, state: State) {
    const today = Math.floor(this.now() / DAY);
    if (!state.enabled) {state.day = today; return;}
    while (state.day < today) {
      for (const [id, member] of Object.entries(state.members)) {
        if (member.active.includes(state.day)) member.current++;
        else if (!member.paused && member.protectedDay !== state.day && member.current > 0) {
          if (state.recordOnly ? member.current > member.best : member.current > state.lossThreshold) {
            state.pending.push({channelId: state.channelId,
              html: await renderEmbed(DailyStreakLossEmbed, {memberId: id, days: member.current, date: lossDate.format(state.day * DAY)}),
              operationId: await digest(['daily-streak', client.communityId, id, state.day, member.current])});
          }
          member.best = Math.max(member.best, member.current);
          member.current = 0;
        }
        member.active = member.active.filter(day => day > state.day);
      }
      state.day++;
    }
  }
  private async card(client: CommandClient, notice = '') {
    const state = await this.read(client);
    const pausedMembers = Object.entries(state.members).filter(([, member]) => member.paused)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, member]) => ({id, streak: `${member.current} ${member.current === 1 ? 'day' : 'days'}`}));
    let picker = {};
    try {picker = await this.channels.data(client, state.channelId);} catch {notice ||= 'Channels unavailable. Reopen /daily_streak to retry.';}
    return renderEmbed(DailyStreakSettingsEmbed, {...picker, enabled: state.enabled, recordOnly: state.recordOnly, lossThreshold: state.lossThreshold, channelId: state.channelId, revision: String(state.revision), notice, pausedMembers});
  }
  @SlashCommand('daily_streak', 'Manage Daily Streaks and preview loss announcements')
  @RequiresPermissions('administrator')
  @Actions('sendEmbed', 'replyPrivate')
  async manage(context: CommandContext) {await context.replyPrivate({text: 'Daily Streaks settings.', embedHtml: await this.card(context.client)});}

  async update(context: InteractionContext) {
    await this.locked(context.client.communityId, async () => {
      if (context.options.step === 'preview') {
        const state = await this.read(context.client), member = state.members[context.userId];
        await context.replyPrivate({embedHtml: await renderEmbed(DailyStreakLossEmbed, {
          memberId: context.userId, date: lossDate.format(this.now()), days: Math.max(member?.current ?? 0, (member?.best ?? 0) + 1, 7)})});
        return;
      }
      if (context.options.step !== 'save') return;
      const state = await this.read(context.client);
      const notice = (text: string) => context.update([{target: 'notice', text}]);
      if (context.options.revision !== String(state.revision)) {await notice('Settings changed. Reopen /daily_streak before saving.'); return;}
      if (typeof context.options.record_only !== 'boolean') {await notice('Reopen /daily_streak and choose an announcement mode.'); return;}
      const threshold = context.options.loss_threshold;
      if (typeof threshold !== 'number' || !Number.isSafeInteger(threshold) || threshold < 0 || threshold > 1000000) {
        await notice('Enter a whole-day threshold from 0 to 1,000,000.'); return;
      }
      let channel;
      try {channel = await this.channels.resolve(context.client, context.options);} catch (e) {await notice((e as Error).message); return;}
      if (typeof context.options.enabled !== 'boolean' || typeof channel !== 'string' || !(channel === '' || validId(channel)) || context.options.enabled && !channel) {
        await notice('Choose an announcement channel before enabling Daily Streaks.'); return;
      }
      if (channel && !await context.client.permission.can('sendEmbed', {channelId: channel})) {await notice('I need View channels, Send messages and Share media in the announcement channel.'); return;}
      await this.settle(context.client, state);
      if (state.enabled !== context.options.enabled) {
        state.since = this.now(); state.day = Math.floor(this.now() / DAY);
        for (const member of Object.values(state.members)) {member.active = []; member.protectedDay = state.day;}
      }
      state.enabled = context.options.enabled; state.recordOnly = context.options.record_only; state.channelId = channel; state.revision++;
      state.lossThreshold = threshold;
      await this.save(context.client, state);
      await context.update(await this.card(context.client, 'Saved. Days finish at midnight UTC.'));
    });
  }
  @SlashCommand('daily_streak set', 'Set a member’s current daily streak')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  @Option('user', {description: 'Choose a member', type: 'user', required: true})
  @Option('days', {description: 'Current streak length (0–1,000,000)', type: 'integer', required: true})
  async set(context: CommandContext) {await this.changeMember(context, 'set');}

  @SlashCommand('daily_streak pause', 'Protect a member’s streak from inactivity')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  @Option('user', {description: 'Choose a member', type: 'user', required: true})
  async pause(context: CommandContext) {await this.changeMember(context, 'pause');}

  @SlashCommand('daily_streak unpause', 'Resume daily activity requirements for a member')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  @Option('user', {description: 'Choose a member', type: 'user', required: true})
  async unpause(context: CommandContext) {await this.changeMember(context, 'unpause');}

  private async changeMember(context: CommandContext, action: 'set' | 'pause' | 'unpause') {
    const days = context.options.days;
    if (action === 'set' && (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 0 || days > 1000000)) {
      await context.replyPrivate('Enter a whole streak length from 0 to 1,000,000.'); return;
    }
    this.users.invalidate(context.client);
    const query = String(context.options.user ?? '').trim().replace(/^@/, '').replace(/^profile05_/, '');
    const matches = (await this.users.load(context.client)).filter(user => user.id === query || user.name === query);
    if (matches.length !== 1 || matches[0].id === context.client.authorId) {await context.replyPrivate('Choose an active member from the picker.'); return;}
    await this.locked(context.client.communityId, async () => {
      const state = await this.read(context.client);
      await this.settle(context.client, state);
      const member = this.member(state, matches[0].id);
      if (action === 'set') {member.current = Number(days); member.active = []; member.protectedDay = state.day;}
      else {member.paused = action === 'pause'; if (!member.paused) member.protectedDay = state.day;}
      await this.save(context.client, state);
      await context.replyPrivate(`${matches[0].name}: ${member.current} day${member.current === 1 ? '' : 's'}. ${member.paused ? 'Paused: active days still count; inactivity cannot break the streak.' : 'Unpaused: daily activity is required from the next full UTC day.'}`);
    });
  }
  async onMessage(message: {authorId: string; createdAt?: number}, client: CommandClient) {
    await this.locked(client.communityId, async () => {
      const state = await this.read(client);
      if (!state.enabled) return;
      this.mark(state, client, message.authorId, message.createdAt ?? this.now());
      await this.settle(client, state); await this.save(client, state);
    });
  }
  async tracksReactions(client: CommandClient) {return (await this.read(client)).enabled;}
  async onReaction(event: {channelId: string; messageId: string}, client: CommandClient) {
    if (![event.channelId, event.messageId].every(validId)) return;
    await this.locked(client.communityId, async () => {
      const state = await this.read(client);
      if (!state.enabled) return;
      let cursor: string | null = null;
      const seen = new Set<string>();
      do {
        const result = await client.community.query({kind: 'reactions', args: {post_id: `post05_${event.messageId}`, channel_id: `channel05_${event.channelId}`, page: {cursor, limit: 100}}}) as
          {kind: string; args: {value: {rows: {post_id: string; profile_id: string; created_at_ms: string}[]; next_cursor: string | null}}};
        if (result.kind !== 'reactions' || !Array.isArray(result.args?.value?.rows)) throw new Error('Invalid daily streak reaction page.');
        for (const row of result.args.value.rows) if (row.post_id === `post05_${event.messageId}`) this.mark(state, client, row.profile_id.replace(/^profile05_/, ''), Number(row.created_at_ms));
        cursor = result.args.value.next_cursor;
        if (cursor && seen.has(cursor)) throw new Error('Reaction pagination did not advance.');
        if (cursor) seen.add(cursor);
      } while (cursor);
      await this.settle(client, state); await this.save(client, state);
    });
  }
  // Also callable with a controlled clock in the production-path acceptance test.
  async tick(client: CommandClient) {
    await this.locked(client.communityId, async () => {
      const state = await this.read(client);
      if (!state.enabled) return;
      await this.settle(client, state); await this.save(client, state);
      while (state.pending.length) {
        const post = state.pending[0];
        await client.message.sendEmbed(post.html, {channelId: post.channelId, operationId: post.operationId});
        state.pending.shift(); await this.save(client, state);
      }
    });
  }
  async onVoice(page: VoicePage, client: CommandClient) {
    if (page.suspended) return;
    await this.locked(client.communityId, async () => {
      const state = await this.read(client);
      if (!state.enabled) return;
      if (page.resync_required) {
        // A baseline provides real join timestamps, not inferred missed joins.
        for (const member of page.active_call?.participant_states ?? []) {
          this.mark(state, client, voiceUser(member.participant), voiceTime(member.joined_at_unix_ms));
        }
      } else {
        for (const change of page.changes) {
          if (['call.started', 'participant.joined'].includes(change.type) && change.participant) {
            this.mark(state, client, voiceUser(change.participant), voiceTime(change.occurred_at_ms));
          }
        }
      }
      await this.settle(client, state);
      await this.save(client, state);
    });
  }
  async start(client: CommandClient, {signal, log = () => {}}: {signal?: AbortSignal; log?: (message: string) => void} = {}) {
    const previous = this.runtimes.get(client.communityId);
    clearTimeout(previous?.timer);
    const runtime: Runtime = {client, signal, log};
    this.runtimes.set(client.communityId, runtime);
    const running = () => !signal?.aborted && this.runtimes.get(client.communityId) === runtime;
    const schedule = (work: () => Promise<void>, key: 'timer', delay: number) => {
      if (!running()) return;
      runtime[key] = setTimeout(() => void work(), delay);
      (runtime[key] as unknown as {unref?: () => void}).unref?.();
    };
    const midnight = async () => {
      if (!running()) return;
      let retry = false;
      try {await this.tick(client);} catch (e) {retry = true; log(`Daily Streaks rollover/delivery failed; retrying in 30 seconds: ${(e as Error).message}`);}
      schedule(midnight, 'timer', retry ? 30000 : DAY - this.now() % DAY);
    };
    signal?.addEventListener('abort', () => {clearTimeout(runtime.timer); if (this.runtimes.get(client.communityId) === runtime) this.runtimes.delete(client.communityId);}, {once: true});
    await midnight();
  }
}
