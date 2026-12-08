import {createCommunityQueue} from './shared/community-queue.js';
import {type VoicePage, type VoiceParticipant, voiceUser, voiceDevice, voiceTime, voiceId} from './shared/voice.js';
import {SlashCommand, RequiresPermissions, Actions, Option} from '@pulchra/standard-library/commands';
import type {CommandClient, CommandContext, InteractionContext} from './command-context.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {compileEmbed} from '@pulchra/standard-library/embeds';
import {renderEmbed} from './shared/render-card.js';
import {ChannelDirectory} from './shared/channel-selector/directory.js';
import {UserDirectory} from './shared/user-selector/directory.js';
import {LevelsSettingsEmbed} from './levels/settings.embed.js';
import {levelsSettingsScript} from './levels/settings.script.js';
import {LevelsProgressEmbed, levelsProgressPresentation} from './levels/progress.embed.js';
import {rankedEntries} from './leaderboard/ranking.js';
import {MAX_XP, progress, thresholds} from './levels/curve.js';

const WINDOW = 7 * 86400000;
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && !/^0+$/.test(v);
const whole = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const digest = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))), b => b.toString(16).padStart(2, '0')).join('');
type Member = {xp: number; voiceMs: number};
type State = {version: 1; enabled: boolean; doubling: number; messageXp: number; reactionXp: number; voiceXp: number;
  channelId: string; excluded: string[]; revision: number; since: number; members: Record<string, Member>; seen: Record<string, number>;
  pending: {html: string; channelId: string; operationId: string}[];
  topYapper?: {day: number; userId: string; xp: number}};
type Runtime = {signal?: AbortSignal; timer?: ReturnType<typeof setTimeout>;
  voice: Map<string, {user: string; channel: string; call: string; at: number}>;
  baselines: Set<string>; log: (message: string) => void};

export class LevelsModule {
  private locked = createCommunityQueue();
  private channels = new ChannelDirectory();
  private users = new UserDirectory();
  private runtimes = new Map<string, Runtime>();
  private humans = new Map<string, {until: number; human: boolean}>();
  constructor(private readonly directory: URL, private readonly now: () => number = Date.now) {}
  invalidateChannels(client: Pick<CommandClient, 'communityId'>) {this.channels.invalidate(client);}
  async leaderboardEntries(client: CommandClient) {
    const state = await this.read(client);
    return {entries: Object.entries(state.members).filter(([id, m]) => id !== client.authorId && m.xp > 0)
      .map(([id, m]) => ({id, score: m.xp, value: `lvl ${progress(m.xp, state.doubling).level} - ${m.xp.toLocaleString('en-US')}xp`}))};
  }
  private file(community: string) {
    if (!validId(community)) throw new Error('Invalid Levels community.');
    return new URL(`${community}/state.json`, this.directory);
  }
  private async read(client: CommandClient): Promise<State> {
    const state = await readJson(this.file(client.communityId)) as State | undefined;
    if (state === undefined) return {version: 1, enabled: false, doubling: 7, messageXp: 10, reactionXp: 2, voiceXp: 5,
      channelId: '', excluded: [], revision: 0, since: this.now(), members: {}, seen: {}, pending: []};
    if (state.version !== 1 || typeof state.enabled !== 'boolean' || !whole(state.doubling, 50) || !state.doubling ||
        ![state.messageXp, state.reactionXp, state.voiceXp].every(v => whole(v, 1000000)) ||
        !(state.channelId === '' || validId(state.channelId)) || !Array.isArray(state.excluded) || !state.excluded.every(validId) ||
        !whole(state.revision, Number.MAX_SAFE_INTEGER) || !whole(state.since, Number.MAX_SAFE_INTEGER) ||
        !state.members || !state.seen || !Array.isArray(state.pending)) throw new Error('Invalid Levels state.');
    for (const [id, member] of Object.entries(state.members)) if (!validId(id) || !whole(member.xp, MAX_XP) || !whole(member.voiceMs, 59999)) throw new Error('Invalid Levels member.');
    for (const [key, at] of Object.entries(state.seen)) if (!validId(key) || !whole(at, Number.MAX_SAFE_INTEGER)) throw new Error('Invalid Levels activity.');
    for (const post of state.pending) if (!validId(post.channelId) || !validId(post.operationId) || typeof post.html !== 'string') throw new Error('Invalid Levels announcement.');
    if (state.topYapper && (!whole(state.topYapper.day, Number.MAX_SAFE_INTEGER) || !validId(state.topYapper.userId) || !whole(state.topYapper.xp, MAX_XP))) throw new Error('Invalid Top Yapper receipt.');
    return state;
  }
  private save(client: CommandClient, state: State) {
    for (const [key, at] of Object.entries(state.seen)) if (at < this.now() - WINDOW) delete state.seen[key];
    return writeJson(this.file(client.communityId), state);
  }
  private async human(client: CommandClient, id: string) {
    if (!validId(id) || id === client.authorId) return false;
    const key = `${client.communityId}:${id}`, cached = this.humans.get(key);
    if (cached && cached.until > this.now()) return cached.human;
    const member = await client.member.get(id);
    const human = member.state === 'active' && !member.roles.some(role => role.kind === 'bot');
    if (this.humans.size > 10000) this.humans.clear();
    this.humans.set(key, {until: this.now() + 30000, human});
    return human;
  }
  private member(state: State, id: string) {return state.members[id] ??= {xp: 0, voiceMs: 0};}
  private progressData(state: State, id: string, xp: number, announcement = false) {
    const p = progress(xp, state.doubling);
    return {level: p.level, percent: p.percent, memberId: id, total: xp.toLocaleString('en-US'), remaining: p.remaining.toLocaleString('en-US'),
      maximum: p.next === null, enabled: state.enabled, announcement,
      presentation: levelsProgressPresentation(p.percent)};
  }
  private progressEmbed(state: State, id: string, xp: number, announcement = false) {
    return renderEmbed(LevelsProgressEmbed, this.progressData(state, id, xp, announcement));
  }
  private async award(client: CommandClient, state: State, id: string, xp: number) {
    const member = this.member(state, id), before = progress(member.xp, state.doubling).level;
    member.xp = Math.min(MAX_XP, xp);
    if (state.enabled && state.channelId && progress(member.xp, state.doubling).level > before) {
      state.pending.push({channelId: state.channelId, html: await this.progressEmbed(state, id, member.xp, true),
        operationId: crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')});
    }
  }
  private async deliver(client: CommandClient, state: State) {
    if (!state.enabled) return;
    while (state.pending.length) {
      const post = state.pending[0];
      await client.message.sendEmbed(post.html, {channelId: post.channelId, operationId: post.operationId});
      state.pending.shift(); await this.save(client, state);
    }
  }
  async messageXp(client: CommandClient) {return (await this.read(client)).messageXp;}

  // Persist the receipt with the XP change so a stats retry cannot award twice.
  async awardTopYapper(client: CommandClient, day: number, userId: string, xp: number): Promise<number> {
    if (!whole(day, Number.MAX_SAFE_INTEGER) || !validId(userId) || !whole(xp, Number.MAX_SAFE_INTEGER)) throw new Error('Invalid Top Yapper award.');
    let credited = 0;
    await this.locked(client.communityId, async () => {
      const state = await this.read(client);
      if (state.topYapper && state.topYapper.day >= day) {
        if (state.topYapper.day !== day || state.topYapper.userId !== userId) throw new Error('Top Yapper awards must be delivered in day order.');
        credited = state.topYapper.xp; return;
      }
      const before = state.members[userId]?.xp ?? 0;
      credited = Math.min(xp, MAX_XP - before);
      await this.award(client, state, userId, before + credited);
      state.topYapper = {day, userId, xp: credited};
      await this.save(client, state);
    });
    return credited;
  }
  private async card(client: CommandClient, notice = '', draft?: InteractionContext['options'], exclusions?: string[], page = 0) {
    const state = await this.read(client), channels = await this.channels.load(client), table = thresholds(state.doubling);
    if (!exclusions && draft) {
      try {const ids = JSON.parse(String(draft.excluded)); if (Array.isArray(ids) && ids.every(validId)) exclusions = ids;} catch {}
    }
    exclusions ??= state.excluded;
    const list = this.excludedList(exclusions, channels, page), picker = await this.channels.data(client, state.channelId);
    const number = (key: string, max: number, min = 0) => whole(draft?.[key], max) && Number(draft?.[key]) >= min ? Number(draft?.[key]) : undefined;
    const selection = (prefix: string) => {
      const choice = String(draft?.[prefix + 'choice'] ?? '-1');
      return {choice, label: /^\d+$/.test(choice) && channels[Number(choice)] ? `#${channels[Number(choice)].name}` : 'Choose a channel'};
    };
    return renderEmbed(LevelsSettingsEmbed, {enabled: state.enabled, doubling: state.doubling, messageXp: state.messageXp, reactionXp: state.reactionXp, voiceXp: state.voiceXp,
      channelId: state.channelId, ...picker, revision: String(draft?.revision ?? state.revision), notice,
      ...(draft ? {enabled: draft.enabled === true, doubling: number('doubling', 50, 1), messageXp: number('message_xp', 1000000), reactionXp: number('reaction_xp', 1000000), voiceXp: number('voice_xp', 1000000),
        channelId: String(draft.channel ?? ''), choice: selection('').choice, channelLabel: selection('').label, query: String(draft.query ?? ''),
        directoryVersion: String(draft.directory_version ?? picker.directoryVersion)} : {}),
      excludeChoice: selection('exclude_').choice, excludeLabel: selection('exclude_').label, excludeQuery: String(draft?.exclude_query ?? ''),
      excludeVersion: String(draft?.exclude_directory_version ?? picker.directoryVersion),
      script: levelsSettingsScript(channels.map(channel => channel.name)), excluded: JSON.stringify(exclusions),
      excludedRows: list.rows, excludedPages: list.pages, excludedPage: list.page,
      curve: [2, 10, 50, 99].map(level => `Level ${level}: ${table[level - 1].toLocaleString('en-US')}`).join(' · ')});
  }
  private excludedList(ids: string[], channels: {id: string; name: string}[], page = 0) {
    const pages = Math.max(1, Math.ceil(ids.length / 10));
    page = Math.min(page, pages - 1);
    return {page, pages, rows: ids.slice(page * 10, (page + 1) * 10).map(id => {
      const channel = channels.find(channel => channel.id === id);
      return {id, name: channel ? `#${channel.name}` : `Unavailable channel (${id})`};
    })};
  }
  private excludedDraft(value: unknown): string[] {
    if (typeof value !== 'string' || value.length > 8000) throw new Error('Reopen /levels to reload excluded channels.');
    let ids: unknown;
    try {ids = JSON.parse(value);} catch {throw new Error('Reopen /levels to reload excluded channels.');}
    if (!Array.isArray(ids) || !ids.every(validId) || new Set(ids).size !== ids.length) throw new Error('Invalid excluded channel selection.');
    return ids;
  }
  @SlashCommand('levels', 'Configure XP, excluded channels and level-up announcements')
  @RequiresPermissions('administrator')
  @Actions('sendEmbed', 'replyPrivate')
  async manage(context: CommandContext) {
    let embedHtml: string;
    try {
      embedHtml = await this.card(context.client);
    } catch (error) {
      if (!(error instanceof Error && 'status' in error && error.status === 403)) throw error;
      await context.replyPrivate('Morsbot could not read the community channel list for Levels. Check its channel access and try /levels again.');
      return;
    }
    await context.replyPrivate({text: 'Levels settings.', embedHtml});
  }

  async update(context: InteractionContext) {
    await this.locked(context.client.communityId, async () => {
      const state = await this.read(context.client);
      if (context.options.step === 'preview') {
        await context.replyPrivate({embedHtml: await this.progressEmbed(state, context.userId,
          Math.max(state.members[context.userId]?.xp ?? 0, thresholds(state.doubling)[1]), true)}); return;
      }
      if (!['save', 'exclude_add', 'exclude_remove', 'exclude_page'].includes(String(context.options.step))) return;
      const notice = async (text: string) => context.update(await this.card(context.client, text, context.options));
      if (context.options.revision !== String(state.revision)) {await notice('Settings changed. Reopen /levels before saving.'); return;}
      const channels = await this.channels.load(context.client);
      let exclusions: string[];
      try {exclusions = this.excludedDraft(context.options.excluded);}
      catch (e) {await notice((e as Error).message); return;}
      if (context.options.step !== 'save') {
        let page = 0;
        if (context.options.step === 'exclude_add') {
          let selected;
          try {selected = await this.channels.resolve(context.client, context.options, 'exclude_');}
          catch (e) {await notice((e as Error).message); return;}
          if (typeof selected !== 'string' || !channels.some(channel => channel.id === selected)) {await notice('Select a channel to exclude first.'); return;}
          if (!exclusions.includes(selected)) exclusions.push(selected);
          if (JSON.stringify(exclusions).length > 8000) {await notice('The excluded channel list is full. Remove a channel first.'); return;}
          page = Math.floor(exclusions.indexOf(selected) / 10);
        } else if (context.options.step === 'exclude_remove') {
          const selected = context.options.excluded_id;
          if (typeof selected !== 'string' || !exclusions.includes(selected)) {await notice('That channel is no longer in the excluded list.'); return;}
          page = Math.floor(exclusions.indexOf(selected) / 10);
          exclusions = exclusions.filter(id => id !== selected);
        } else {
          if (!whole(context.options.page, 1000)) return;
          page = context.options.page;
        }
        await context.update(await this.card(context.client, 'Click Save settings to apply changes.', context.options, exclusions, page));
        return;
      }
      const {enabled, doubling, message_xp, reaction_xp, voice_xp} = context.options;
      if (exclusions.some(id => !channels.some(channel => channel.id === id) && !state.excluded.includes(id))) {
        await notice('An excluded channel is no longer available. Remove it and select again.'); return;
      }
      if (typeof enabled !== 'boolean' || !whole(doubling, 50) || doubling < 1 || ![message_xp, reaction_xp, voice_xp].every(v => whole(v, 1000000))) {
        await notice('Use whole numbers: doubling from 1 to 50, XP awards from 0 to 1,000,000.'); return;
      }
      let channel: string | number | boolean = '';
      try {
        channel = await this.channels.resolve(context.client, context.options);
        if (enabled && channel && !channels.some(c => c.id === channel)) throw new Error('Choose an available announcement channel.');
      } catch (e) {await notice((e as Error).message); return;}
      if (typeof channel !== 'string' || !(channel === '' || validId(channel)) || enabled && !channel) {await notice('Choose a level-up announcement channel before enabling Levels.'); return;}
      if (enabled && channel && !await context.client.permission.can('sendEmbed', {channelId: channel})) {await notice('I need View channels, Send messages and Share media in the announcement channel.'); return;}
      Object.assign(state, {enabled, doubling, messageXp: message_xp, reactionXp: reaction_xp, voiceXp: voice_xp,
        channelId: channel, excluded: [...new Set(exclusions)], since: this.now(), revision: state.revision + 1});
      for (const session of this.runtimes.get(context.client.communityId)?.voice.values() ?? []) session.at = this.now();
      // Fractions earned under the previous award rate must not acquire a new price.
      for (const member of Object.values(state.members)) member.voiceMs = 0;
      await this.save(context.client, state);
      await context.update(await this.card(context.client, 'Saved. New activity uses these settings.'));
    });
  }
  private async target(context: CommandContext) {
    this.users.invalidate(context.client);
    const query = String(context.options.user ?? context.userId).trim().replace(/^@/, '').replace(/^profile05_/, '');
    const matches = (await this.users.load(context.client)).filter(user => user.id === query || user.name === query);
    if (matches.length !== 1 || matches[0].id===context.client.authorId ||
        (matches[0].isBot ?? !await this.human(context.client, matches[0].id))) {
      await context.replyPrivate('Choose an active non-bot member from the picker.'); return null;
    }
    return matches[0];
  }
  @SlashCommand('levels view', 'View a member’s level and XP progress')
  @Actions('replyPrivate')
  @Option('user', {description: 'Choose a member; defaults to you', type: 'user'})
  async view(context: CommandContext) {
    const target = await this.target(context); if (!target) return;
    const state = await this.read(context.client);
    const entries = Object.entries(state.members).map(([id, member]) => ({id, score: member.xp}));
    const rank = rankedEntries(entries, context.client.authorId).findIndex(entry => entry.id === target.id) + 1;
    const card = await compileEmbed(LevelsProgressEmbed, {...this.progressData(state, target.id, state.members[target.id]?.xp ?? 0),
      rankLabel: rank ? `rank #${rank}` : 'unranked'});
    await context.replyPrivate({text: `${target.name}'s level progress.`, embedHtml:card.html, embedTree:card.tree});
  }
  @SlashCommand('levels set', 'Set a member’s total XP')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  @Option('user', {description: 'Choose a member', type: 'user', required: true})
  @Option('xp', {description: 'Total XP (0–200,000,000)', type: 'integer', required: true})
  async set(context: CommandContext) {await this.change(context, false);}

  @SlashCommand('levels give', 'Grant additional XP to a member')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  @Option('user', {description: 'Choose a member', type: 'user', required: true})
  @Option('xp', {description: 'XP to add (1–200,000,000)', type: 'integer', required: true})
  async give(context: CommandContext) {await this.change(context, true);}

  private async change(context: CommandContext, give: boolean) {
    const xp = context.options.xp;
    if (!whole(xp, MAX_XP) || give && xp === 0) {await context.replyPrivate(`Enter a whole XP amount from ${give ? 1 : 0} to 200,000,000.`); return;}
    const target = await this.target(context); if (!target) return;
    await this.locked(context.client.communityId, async () => {
      const state = await this.read(context.client), key = await digest(['command', context.id]);
      if (state.seen[key] !== undefined) {await context.replyPrivate('This XP change has already been applied.'); return;}
      const total = give ? (state.members[target.id]?.xp ?? 0) + xp : xp;
      if (total > MAX_XP) {await context.replyPrivate('That grant would exceed the 200,000,000 XP limit.'); return;}
      await this.award(context.client, state, target.id, total);
      state.seen[key] = this.now();
      await this.save(context.client, state);
      await context.replyPrivate(`${target.name}: ${total.toLocaleString('en-US')} XP · Level ${progress(total, state.doubling).level}.`);
    });
  }
  private eligible(state: State, channel: string, at: number) {
    return state.enabled && validId(channel) && !state.excluded.includes(channel) && Number.isSafeInteger(at) && at >= state.since && at >= this.now() - WINDOW && at <= this.now();
  }
  async onMessage(message: {id: string; channelId: string; authorId: string; createdAt?: number}, client: CommandClient) {
    await this.locked(client.communityId, async () => {
      const state = await this.read(client), at = message.createdAt;
      if (at === undefined || !validId(message.id) || !this.eligible(state, message.channelId, at) || !state.messageXp) return;
      const key = await digest(['message', message.channelId, message.id]);
      if (state.seen[key] !== undefined || !await this.human(client, message.authorId)) return;
      await this.award(client, state, message.authorId, (state.members[message.authorId]?.xp ?? 0) + state.messageXp);
      state.seen[key] = at; await this.save(client, state);
    });
  }
  async tracksReactions(client: CommandClient) {return (await this.read(client)).enabled;}
  async onReaction(event: {channelId: string; messageId: string}, client: CommandClient) {
    if (![event.channelId, event.messageId].every(validId)) return;
    await this.locked(client.communityId, async () => {
      const state = await this.read(client);
      if (!this.eligible(state, event.channelId, this.now()) || !state.reactionXp) return;
      let cursor: string | null = null;
      const pages = new Set<string>();
      do {
        const result = await client.community.query({kind: 'reactions', args: {post_id: `post05_${event.messageId}`, channel_id: `channel05_${event.channelId}`, page: {cursor, limit: 100}}}) as
          {kind: string; args: {value: {rows: {post_id: string; profile_id: string; emoji: string; created_at_ms: string}[]; next_cursor: string | null}}};
        if (result.kind !== 'reactions' || !Array.isArray(result.args?.value?.rows)) throw new Error('Invalid Levels reaction page.');
        for (const row of result.args.value.rows) {
          if (row.post_id !== `post05_${event.messageId}` || typeof row.emoji !== 'string') continue;
          const at = Number(row.created_at_ms), user = row.profile_id.replace(/^profile05_/, '');
          if (!this.eligible(state, event.channelId, at)) continue;
          const key = await digest(['reaction', event.channelId, row.post_id, user, row.emoji, row.created_at_ms]);
          if (state.seen[key] !== undefined || !await this.human(client, user)) continue;
          await this.award(client, state, user, (state.members[user]?.xp ?? 0) + state.reactionXp);
          state.seen[key] = at;
        }
        cursor = result.args.value.next_cursor;
        if (cursor && pages.has(cursor)) throw new Error('Reaction pagination did not advance.');
        if (cursor) pages.add(cursor);
      } while (cursor);
      await this.save(client, state);
    });
  }
  private async creditVoice(client: CommandClient, state: State, runtime: Runtime, at: number) {
    const starts = new Map<string, number>();
    for (const session of runtime.voice.values()) {
      if (this.eligible(state, session.channel, at) && state.voiceXp && at > session.at) {
        starts.set(session.user, Math.min(starts.get(session.user) ?? at, session.at));
      }
      session.at = Math.max(session.at, at);
    }
    // Concurrent devices/channels count once per member.
    for (const [user, start] of starts) {
      const member = this.member(state, user), total = member.voiceMs + at - start;
      member.voiceMs = total % 60000;
      const minutes = Math.floor(total / 60000);
      if (minutes) await this.award(client, state, user, Math.min(MAX_XP, member.xp + minutes * state.voiceXp));
    }
  }
  async onVoice(page: VoicePage, client: CommandClient) {
    await this.locked(client.communityId, async () => {
      const runtime = this.runtimes.get(client.communityId);
      if (!runtime || runtime.signal?.aborted) return;
      const clear = () => {
        for (const [key, session] of runtime.voice) if (session.channel === page.channel_id) runtime.voice.delete(key);
      };
      if (page.suspended) {clear(); runtime.baselines.delete(page.channel_id); return;}
      const state = await this.read(client);
      const join = async (participant: VoiceParticipant, call: string, at: number) => {
        const user = voiceUser(participant), device = voiceDevice(participant);
        if (!await this.human(client, user)) return;
        const key = `${page.channel_id}:${call}:${user}:${device}`;
        if (!runtime.voice.has(key)) runtime.voice.set(key, {user, channel:page.channel_id, call, at:Math.max(at, state.since)});
      };
      if (page.resync_required || !runtime.baselines.has(page.channel_id)) {
        clear();
        if (page.active_call) for (const member of page.active_call.participant_states) {
          await join(member.participant, voiceId(page.active_call.call_id, 'call_'), this.now());
        }
        runtime.baselines.add(page.channel_id);
        return; // A head snapshot may be newer than the accompanying deltas.
      }
      for (const change of page.changes) {
        const key = await digest(['voice', page.channel_id, voiceId(change.id)]);
        if (state.seen[key] !== undefined) continue;
        const at = Math.min(voiceTime(change.occurred_at_ms), this.now()), call = voiceId(change.call_id);
        await this.creditVoice(client, state, runtime, at);
        if (['call.started', 'participant.joined'].includes(change.type) && change.participant) await join(change.participant, call, at);
        else if (change.type === 'participant.left' && change.participant) runtime.voice.delete(`${page.channel_id}:${call}:${voiceUser(change.participant)}:${voiceDevice(change.participant)}`);
        else if (change.type === 'call.ended') for (const [key, session] of runtime.voice) {
          if (session.channel === page.channel_id && session.call === call) runtime.voice.delete(key);
        }
        state.seen[key] = at;
      }
      await this.save(client, state);
    });
  }
  async tick(client: CommandClient) {
    await this.locked(client.communityId, async () => {
      const state = await this.read(client), runtime = this.runtimes.get(client.communityId);
      if (runtime && !runtime.signal?.aborted) {await this.creditVoice(client, state, runtime, this.now()); await this.save(client, state);}
      await this.deliver(client, state);
    });
  }
  async start(client: CommandClient, {signal, log = () => {}}: {signal?: AbortSignal; log?: (message: string) => void} = {}) {
    clearTimeout(this.runtimes.get(client.communityId)?.timer);
    const runtime: Runtime = {signal, log, voice: new Map(), baselines: new Set()};
    this.runtimes.set(client.communityId, runtime);
    const running = () => !signal?.aborted && this.runtimes.get(client.communityId) === runtime;
    const run = async () => {
      if (!running()) return;
      try {await this.tick(client);} catch (e) {log(`Levels announcement failed; retrying: ${(e as Error).message}`);}
      if (running()) {runtime.timer = setTimeout(() => void run(), 5000); (runtime.timer as unknown as {unref?: () => void}).unref?.();}
    };
    signal?.addEventListener('abort', () => {clearTimeout(runtime.timer); if (this.runtimes.get(client.communityId) === runtime) this.runtimes.delete(client.communityId);}, {once: true});
    await run();
  }
}
