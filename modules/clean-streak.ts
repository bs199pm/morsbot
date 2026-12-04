import {createCommunityQueue} from './shared/community-queue.js';
import {SlashCommand, RequiresPermissions, Actions} from '@pulchra/standard-library/commands';
import type {CommandClient, CommandContext, InteractionContext} from './command-context.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {ChannelDirectory} from './shared/channel-selector/directory.js';
import {CleanStreakSettingsEmbed} from './clean-streak/settings.embed.js';
import {CleanStreakManageEmbed} from './clean-streak/manage.embed.js';
import {CleanStreakNoticeEmbed} from './clean-streak/notice.embed.js';
import {cleanStreakDuration} from './clean-streak/duration.js';

const DAY = 86400000;
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && !/^0+$/.test(v);
const integer = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const newId = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
type Streak = {id: string; owner: string; name: string; startedAt: number; public: boolean; revision: number; milestone: number};
type Pending = {streakId: string; kind: 'loss' | 'milestone'; days: number; duration?: string; operationId: string};
type State = {version: 1; enabled: boolean; channelId: string; announceLosses: boolean; announceMilestones: boolean; milestoneDays: number; revision: number; members: Record<string, number>; streaks: Record<string, Streak>; pending: Pending[]};

export class CleanStreakModule {
  private channels = new ChannelDirectory();
  private locked = createCommunityQueue();
  private runtimes = new Map<string, {timer?: ReturnType<typeof setTimeout>}>();
  constructor(private readonly directory: URL, private readonly now: () => number = Date.now) {}
  invalidateChannels(client: Pick<CommandClient, 'communityId'>) {this.channels.invalidate(client);}
  private file(community: string) {
    if (!validId(community)) throw new Error('Invalid clean streak community.');
    return new URL(`${community}/state.json`, this.directory);
  }
  private async read(client: CommandClient): Promise<State> {
    const state = await readJson(this.file(client.communityId)) as State | undefined;
    if (state === undefined) return {version: 1, enabled: false, channelId: '', announceLosses: false, announceMilestones: true, milestoneDays: 7, revision: 0, members: {}, streaks: {}, pending: []};
    if (state.version !== 1 || typeof state.enabled !== 'boolean' || typeof state.announceLosses !== 'boolean' || typeof state.announceMilestones !== 'boolean' ||
        !(state.channelId === '' || validId(state.channelId)) || !integer(state.revision) || !integer(state.milestoneDays) || state.milestoneDays < 1 || state.milestoneDays > 3650 ||
        !state.members || !state.streaks || !Array.isArray(state.pending)) throw new Error('Invalid clean streak state.');
    for (const [id, revision] of Object.entries(state.members)) if (!validId(id) || !integer(revision)) throw new Error('Invalid clean streak member.');
    for (const [id, s] of Object.entries(state.streaks)) if (!validId(id) || s.id !== id || !validId(s.owner) || typeof s.name !== 'string' || !s.name.trim() || s.name.length > 80 ||
        !integer(s.startedAt) || typeof s.public !== 'boolean' || !integer(s.revision) || !integer(s.milestone)) throw new Error('Invalid clean streak.');
    for (const p of state.pending) if (!validId(p.streakId) || !validId(p.operationId) || !['loss', 'milestone'].includes(p.kind) || !integer(p.days) ||
        p.duration !== undefined && (typeof p.duration !== 'string' || !p.duration || p.duration.length > 160)) throw new Error('Invalid clean streak announcement.');
    return state;
  }
  private save(client: CommandClient, state: State) {return writeJson(this.file(client.communityId), state);}
  private days(streak: Streak) {return Math.max(0, Math.floor((this.now() - streak.startedAt) / DAY));}
  private baseline(state: State, streak: Streak) {streak.milestone = Math.floor(this.days(streak) / state.milestoneDays) * state.milestoneDays;}
  private notice(memberId: string, name: string, duration: string, loss: boolean) {return renderEmbed(CleanStreakNoticeEmbed, {memberId, name, duration, loss});}
  private async settingsCard(client: CommandClient, notice = '') {
    const state = await this.read(client);
    let picker = {};
    try {picker = await this.channels.data(client, state.channelId);} catch {notice ||= 'Channels unavailable. Reopen /clean_streaks to retry.';}
    return renderEmbed(CleanStreakSettingsEmbed, {...picker, enabled: state.enabled, announceLosses: state.announceLosses, announceMilestones: state.announceMilestones,
      milestoneDays: state.milestoneDays, channelId: state.channelId, revision: String(state.revision), notice});
  }
  private async manageCard(client: CommandClient, owner: string, notice = '', view = 'list', selected?: Streak, page = 0) {
    const state = await this.read(client);
    const now = this.now();
    const streaks = Object.values(state.streaks).filter(s => s.owner === owner).map((s, index) => ({...s, index,
      duration: cleanStreakDuration(s.startedAt, now), since: new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
      }).format(s.startedAt) + ' UTC'}));
    const pages = Math.max(1, Math.ceil(streaks.length / 10));
    page = Math.max(0, Math.min(pages - 1, page));
    return renderEmbed(CleanStreakManageEmbed, {owner, enabled: state.enabled, revision: String(state.members[owner] ?? 0), streaks: streaks.slice(page * 10, (page + 1) * 10), total: streaks.length, page, pages, notice, view,
      selectedId: selected?.id ?? '', selectedName: selected?.name ?? ''});
  }
  @SlashCommand('clean_streaks', 'Configure clean streaks and preview announcements')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  async settings(context: CommandContext) {await context.replyPrivate({text: 'Clean Streaks settings.', embedHtml: await this.settingsCard(context.client)});}

  @SlashCommand('clean_streaks manage', 'Create and manage your clean streaks privately')
  @Actions('replyPrivate')
  async manage(context: CommandContext) {await context.replyPrivate({text: 'Your clean streaks.', embedHtml: await this.manageCard(context.client, context.userId)});}

  async updateSettings(context: InteractionContext) {
    await this.locked(context.client.communityId, async () => {
      const state = await this.read(context.client), options = context.options;
      if (options.step === 'preview_loss' || options.step === 'preview_milestone') {
        const now = this.now();
        await context.replyPrivate({embedHtml: await this.notice(context.userId, 'Example clean streak', cleanStreakDuration(now - state.milestoneDays * DAY, now), options.step === 'preview_loss')}); return;
      }
      if (options.step !== 'save') return;
      const fail = (text: string) => context.update([{target: 'notice', text}]);
      if (options.revision !== String(state.revision)) {await fail('Settings changed. Reopen /clean_streaks before saving.'); return;}
      if (typeof options.enabled !== 'boolean' || typeof options.announce_losses !== 'boolean' || typeof options.announce_milestones !== 'boolean' ||
          !integer(options.milestone_days) || options.milestone_days < 1 || options.milestone_days > 3650) {await fail('Choose the announcement options and a whole milestone interval from 1 to 3,650 days.'); return;}
      let channel;
      try {channel = await this.channels.resolve(context.client, options);} catch (e) {await fail((e as Error).message); return;}
      if (typeof channel !== 'string' || !(channel === '' || validId(channel)) || options.enabled && (options.announce_losses || options.announce_milestones) && !channel) {
        await fail('Choose an announcement channel before enabling announcements.'); return;
      }
      if (options.enabled && (options.announce_losses || options.announce_milestones) && channel && !await context.client.permission.can('sendEmbed', {channelId: channel})) {
        await fail('I need View channels, Send messages and Share media in the announcement channel.'); return;
      }
      const rebaseline = state.enabled !== options.enabled || state.announceMilestones !== options.announce_milestones || state.milestoneDays !== options.milestone_days;
      // Pending sends retain their delivery identity. A settings change cancels them,
      // so an uncertain delivery cannot be retried into a different channel.
      if (rebaseline || state.channelId !== channel || state.announceLosses !== options.announce_losses) state.pending = [];
      state.enabled = options.enabled; state.channelId = channel; state.announceLosses = options.announce_losses;
      state.announceMilestones = options.announce_milestones; state.milestoneDays = options.milestone_days; state.revision++;
      if (rebaseline) for (const s of Object.values(state.streaks)) this.baseline(state, s);
      await this.save(context.client, state);
      await context.update(await this.settingsCard(context.client, 'Saved. Milestones use full 24-hour days.'));
    });
  }

  async update(context: InteractionContext) {
    await this.locked(context.client.communityId, async () => {
      const {client, userId, options} = context, state = await this.read(client);
      const page = options.page === '1' || options.page === 1 ? 1 : 0;
      const fail = (text: string) => context.update([{target: 'notice', text}]);
      if (!validId(userId) || options.owner !== userId) {await fail('Open your own pane with /clean_streaks manage.'); return;}
      if (['list', 'next', 'previous'].includes(String(options.step))) {
        await context.update(await this.manageCard(client, userId, '', 'list', undefined, page + (options.step === 'next' ? 1 : options.step === 'previous' ? -1 : 0))); return;
      }
      if (options.revision !== String(state.members[userId] ?? 0)) {await fail('Your streaks changed. Reopen /clean_streaks manage.'); return;}
      if (options.step === 'new') {await context.update(await this.manageCard(client, userId, '', 'new')); return;}
      if (options.step === 'create') {
        const name = typeof options.name === 'string' ? options.name.trim() : '';
        const date = typeof options.start_date === 'string' ? options.start_date.trim() : '';
        const startedAt = date ? Date.parse(`${date}T00:00:00.000Z`) : this.now();
        if (!name || name.length > 80 || typeof options.public !== 'boolean') {await fail('Enter a name of 1–80 characters and choose public or private.'); return;}
        if (!integer(startedAt) || startedAt > this.now() || date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(startedAt).toISOString().slice(0, 10) !== date)) {
          await fail('Use a real date from 1970 onward in YYYY-MM-DD format, no later than today (UTC). Leave blank to start now.'); return;
        }
        const own = Object.values(state.streaks).filter(s => s.owner === userId);
        if (own.length >= 20) {await fail('You can track up to 20 streaks. Delete one before adding another.'); return;}
        if (own.some(s => s.name.toLowerCase() === name.toLowerCase())) {await fail('You already have a streak with that name.'); return;}
        const streak: Streak = {id: newId(), owner: userId, name, startedAt, public: options.public, revision: 0, milestone: 0};
        this.baseline(state, streak); state.streaks[streak.id] = streak;
      } else {
        const streak = state.streaks[String(options.streak_id)];
        if (!streak || streak.owner !== userId) {await fail('That streak is unavailable. Reopen /clean_streaks manage.'); return;}
        if (options.step === 'reset' || options.step === 'delete') {await context.update(await this.manageCard(client, userId, '', String(options.step), streak)); return;}
        if (options.step === 'privacy') {
          if (typeof options.public !== 'boolean') {await fail('Choose public or private.'); return;}
          streak.public = options.public; this.baseline(state, streak);
          state.pending = state.pending.filter(p => p.streakId !== streak.id);
        } else if (options.step === 'confirm_delete') {
          delete state.streaks[streak.id]; state.pending = state.pending.filter(p => p.streakId !== streak.id);
        } else if (options.step === 'confirm_reset') {
          state.pending = state.pending.filter(p => p.streakId !== streak.id || p.kind === 'loss');
          if (state.enabled && streak.public && state.announceLosses && state.channelId) state.pending.push({streakId: streak.id, kind: 'loss', days: this.days(streak),
            duration: cleanStreakDuration(streak.startedAt, this.now()), operationId: newId()});
          streak.startedAt = this.now(); streak.milestone = 0;
        } else return;
        streak.revision++;
      }
      state.members[userId] = (state.members[userId] ?? 0) + 1;
      await this.save(client, state);
      const nextPage = options.step === 'create' ? Math.floor((Object.values(state.streaks).filter(s => s.owner === userId).length - 1) / 10) : page;
      await context.update(await this.manageCard(client, userId, options.step === 'confirm_reset' ? 'Streak restarted. A fresh start begins now.' : 'Saved.', 'list', undefined, nextPage));
    });
  }

  // Uses the same persisted state and delivery path from startup and acceptance tests.
  async tick(client: CommandClient) {
    await this.locked(client.communityId, async () => {
      const state = await this.read(client);
      if (!state.enabled) return;
      let changed = false;
      for (const s of Object.values(state.streaks)) {
        const milestone = Math.floor(this.days(s) / state.milestoneDays) * state.milestoneDays;
        if (milestone <= s.milestone) continue;
        if (s.public && state.announceMilestones && state.channelId) state.pending.push({streakId: s.id, kind: 'milestone', days: milestone,
          duration: cleanStreakDuration(s.startedAt, s.startedAt + milestone * DAY), operationId: newId()});
        s.milestone = milestone; changed = true;
      }
      if (changed) await this.save(client, state);
      while (state.pending.length) {
        const post = state.pending[0], streak = state.streaks[post.streakId];
        if (streak?.public && state.channelId && (post.kind === 'loss' ? state.announceLosses : state.announceMilestones)) {
          // Older queued announcements only recorded whole days.
          const duration = post.duration ?? `${post.days} ${post.days === 1 ? 'day' : 'days'}, 0 minutes`;
          await client.message.sendEmbed(await this.notice(streak.owner, streak.name, duration, post.kind === 'loss'), {channelId: state.channelId, operationId: post.operationId});
        }
        state.pending.shift(); await this.save(client, state);
      }
    });
  }
  async start(client: CommandClient, {signal, log = () => {}}: {signal?: AbortSignal; log?: (message: string) => void} = {}) {
    clearTimeout(this.runtimes.get(client.communityId)?.timer);
    const runtime: {timer?: ReturnType<typeof setTimeout>} = {};
    this.runtimes.set(client.communityId, runtime);
    const running = () => !signal?.aborted && this.runtimes.get(client.communityId) === runtime;
    const poll = async () => {
      if (!running()) return;
      try {await this.tick(client);} catch (e) {log(`Clean Streaks announcement delivery failed; retrying in 30 seconds: ${(e as Error).message}`);}
      if (!running()) return;
      runtime.timer = setTimeout(() => void poll(), 30000);
      (runtime.timer as unknown as {unref?: () => void}).unref?.();
    };
    signal?.addEventListener('abort', () => {clearTimeout(runtime.timer); if (this.runtimes.get(client.communityId) === runtime) this.runtimes.delete(client.communityId);}, {once: true});
    await poll();
  }
}
