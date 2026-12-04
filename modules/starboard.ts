import {SlashCommand, RequiresPermissions, Actions} from '@pulchra/standard-library/commands';
import type {CommandContext, CommandClient, InteractionContext} from './command-context.js';
import {readJson, writeJson, listJsonFiles} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {StarboardSettingsEmbed} from './starboard/settings.embed.js';
import {StarboardPostEmbed} from './starboard/post.embed.js';
import {ChannelDirectory} from './shared/channel-selector/directory.js';

type Settings = {enabled: boolean; emojis: string[]; threshold: number; multiple: boolean; channelId: string; removeBelow: boolean};
type Event = {id: string; messageId: string; channelId: string};
type Post = {post_id: string; channel_id: string; author_profile_id: string; body: string; content_warning: string | null; revision: string};
type Reaction = {post_id: string; profile_id: string; emoji: string};
type Repost = {sourceChannel: string; messageId: string; generation: number; postId: string | null; channelId: string;
  authorId?: string;
  pending?: {operationId: string; html: string; contentWarning?: string}};
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);
const digest = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(JSON.stringify(value)))), byte => byte.toString(16).padStart(2, '0')).join('');
const defaults = (): Settings => ({enabled: false, emojis: ['⭐'], threshold: 3, multiple: false, channelId: '', removeBelow: true});

export class StarboardModule {
  private locks = new Map<string, Promise<void>>();
  private channelDirectory = new ChannelDirectory();
  constructor(private readonly directory: URL) {}
  invalidateChannels(client: Pick<CommandClient, 'communityId'>) {this.channelDirectory.invalidate(client);}

  async leaderboardEntries(client: CommandClient) {
    const counts = new Map<string, number>();
    await this.locked(client.communityId, async () => {
      for (const file of await listJsonFiles(new URL('posts/', this.folder(client.communityId)))) {
        const state = await readJson(file) as Repost;
        // A removed repost still counts; retries and re-qualifying messages count once.
        if (!state.postId && !state.generation) continue;
        if (!validId(state.authorId)) {
          const original = await this.post(client, state.sourceChannel, state.messageId);
          const author = original?.author_profile_id.replace(/^profile05_/, '');
          if (!validId(author)) continue;
          state.authorId = author;
          await writeJson(file, state);
        }
        if (state.authorId !== client.authorId) counts.set(state.authorId!, (counts.get(state.authorId!) ?? 0) + 1);
      }
    });
    return {entries: [...counts].map(([id, score]) => ({id, score, value: `${score.toLocaleString('en-US')} ${score === 1 ? 'repost' : 'reposts'}`}))};
  }

  private folder(community: string) {
    if (!validId(community)) throw new Error('Invalid starboard community.');
    return new URL(`${community}/`, this.directory);
  }
  private file(community: string) {return new URL('settings.json', this.folder(community));}
  private repostFile(community: string, message: string) {
    if (!validId(message)) throw new Error('Invalid starboard message.');
    return new URL(`posts/${message}.json`, this.folder(community));
  }
  private async locked(community: string, work: () => Promise<void>) {
    const pending = (this.locks.get(community) ?? Promise.resolve()).catch(() => {}).then(work);
    this.locks.set(community, pending);
    try {await pending;} finally {if (this.locks.get(community) === pending) this.locks.delete(community);}
  }
  async settings(client: CommandClient): Promise<Settings> {
    const saved = await readJson(this.file(client.communityId)) as Settings | undefined;
    if (saved === undefined) return defaults();
    if (!saved || typeof saved.enabled !== 'boolean' || !Array.isArray(saved.emojis) || !saved.emojis.length ||
      saved.emojis.some(emoji => typeof emoji !== 'string' || !emoji) || !Number.isSafeInteger(saved.threshold) || saved.threshold < 1 ||
      typeof saved.multiple !== 'boolean' || typeof saved.removeBelow !== 'boolean' || !(saved.channelId === '' || validId(saved.channelId))) {
      throw new Error('Invalid starboard settings.');
    }
    return saved;
  }
  private async card(client: CommandClient, notice = '') {
    const saved = await this.settings(client);
    let picker = {};
    try {picker = await this.channelDirectory.data(client, saved.channelId);}
    catch {notice ||= 'Channels unavailable. Reopen /starboard to retry.';}
    return renderEmbed(StarboardSettingsEmbed, {...saved, ...picker, emojis: saved.emojis.join(' '), revision: await digest(saved), notice});
  }

  @SlashCommand('starboard', 'Manage starboard reactions, reposting and preview')
  @RequiresPermissions('administrator')
  @Actions('sendEmbed', 'replyPrivate')
  async manage(context: CommandContext) {
    await context.replyPrivate({text: 'Starboard settings.', embedHtml: await this.card(context.client)});
  }

  private async emojis(value: unknown, client: CommandClient): Promise<string[]> {
    if (typeof value !== 'string' || new TextEncoder().encode(value).length > 2000) throw new Error('Enter up to 20 emojis separated by spaces or commas.');
    const tokens = value.trim().split(/[\s,]+/u).filter(Boolean);
    if (!tokens.length || tokens.length > 20) throw new Error('Enter between 1 and 20 emojis.');
    const custom = new Map<string, string>();
    if (tokens.some(token => token.startsWith(':') || token.startsWith('ce_'))) {
      let after = '';
      const seen = new Set<string>();
      do {
        const page = await client.asset.get({kind: 'emojis', after}) as {rows: {id: string; name: string}[]; next: string | null};
        if (!Array.isArray(page.rows)) throw new Error('Custom emojis are unavailable.');
        for (const emoji of page.rows) {custom.set(`:${emoji.name}:`, emoji.id); custom.set(emoji.id, emoji.id);}
        if (!page.next) break;
        if (seen.has(page.next)) throw new Error('Custom emoji pagination did not advance.');
        seen.add(page.next); after = page.next;
      } while (true);
    }
    const segments = new Intl.Segmenter('en', {granularity: 'grapheme'});
    return [...new Set(tokens.map(token => {
      if (custom.has(token)) return custom.get(token)!;
      if (Array.from(segments.segment(token)).length !== 1 || !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(token) ||
        new TextEncoder().encode(token).length > 64) throw new Error(`“${token}” is not an available emoji. Separate emojis with spaces.`);
      return token;
    }))];
  }

  async update(context: InteractionContext) {
    await this.locked(context.client.communityId, async () => {
      if (context.options.step === 'preview') {
        const saved = await this.settings(context.client);
        let original: Post | undefined;
        // Posts arrive newest first. Use the invoking member's latest text message.
        for await (const rows of this.pages<Post>(context.client, 'posts', context.channelId)) {
          original = rows.find(row => row.channel_id === `channel05_${context.channelId}` &&
            row.author_profile_id === `profile05_${context.userId}` && row.body.trim());
          if (original) break;
        }
        if (!original) {
          await context.update([{target: 'notice', text: 'Send a message in this channel, then click Preview repost.'}]);
          return;
        }
        await context.replyPrivate({embedHtml: await this.renderPost(context.client, original, context.channelId, saved.threshold, original.content_warning ?? '')});
        return;
      }
      if (context.options.step !== 'save') return;
      const saved = await this.settings(context.client);
      const notice = (text: string) => context.update([{target: 'notice', text}]);
      if (context.options.revision !== await digest(saved)) {await notice('Settings changed. Reopen /starboard before saving.'); return;}
      const {enabled, threshold, multiple, remove_below: removeBelow} = context.options;
      let channel;
      try {channel = await this.channelDirectory.resolve(context.client, context.options);}
      catch (error) {await notice(error instanceof Error ? error.message : 'Channels unavailable. Try saving again.'); return;}
      if (typeof enabled !== 'boolean' || typeof multiple !== 'boolean' || typeof removeBelow !== 'boolean' ||
        typeof threshold !== 'number' || !Number.isSafeInteger(threshold) || threshold < 1 || threshold > 1000000) {
        await notice('Choose a whole-number threshold from 1 to 1,000,000 and valid switches.'); return;
      }
      if (typeof channel !== 'string' || !(channel === '' || validId(channel)) || enabled && !channel) {
        await notice('Choose a starboard channel before enabling the module.'); return;
      }
      let emojis: string[];
      try {emojis = await this.emojis(context.options.emojis, context.client);}
      catch (error) {await notice(error instanceof Error ? error.message : 'Could not load emojis.'); return;}
      if (channel && (enabled || channel !== saved.channelId) && !await context.client.permission.can('sendEmbed', {channelId: channel})) {
        await notice('I need View channels, Send messages and Share media in the starboard channel.'); return;
      }
      await writeJson(this.file(context.client.communityId), {enabled, threshold, multiple, removeBelow, channelId: channel, emojis});
      await context.update(await this.card(context.client, 'Saved. Settings apply when reactions change. Existing reposts keep their original channel.'));
    });
  }

  private async *pages<T>(client: CommandClient, kind: 'posts' | 'reactions', channel: string, message?: string): AsyncGenerator<T[]> {
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const response = await client.community.query({kind, args: {channel_id: `channel05_${channel}`, ...(message?{post_id:`post05_${message}`}:{}), page: {cursor, limit: 100}}}) as
        {kind: string; args?: {value?: {rows: T[]; next_cursor: string | null}}};
      const page = response.args?.value;
      if (response.kind !== kind || !Array.isArray(page?.rows)) throw new Error(`Invalid starboard ${kind} page.`);
      yield page.rows;
      cursor = page.next_cursor;
      if (cursor && seen.has(cursor)) throw new Error(`Starboard ${kind} pagination did not advance.`);
      if (cursor) seen.add(cursor);
    } while (cursor);
  }
  private async post(client: CommandClient, channel: string, message: string) {
    for await (const rows of this.pages<Post>(client, 'posts', channel,message)) {
      const found = rows.find(row => row.post_id === `post05_${message}` && row.channel_id === `channel05_${channel}`);
      if (found) return found;
    }
    return null;
  }
  private async count(client: CommandClient, event: Event, settings: Settings) {
    const votes = new Set<string>();
    for await (const rows of this.pages<Reaction>(client, 'reactions', event.channelId,event.messageId)) {
      for (const row of rows) if (row.post_id === `post05_${event.messageId}` && settings.emojis.includes(row.emoji)) {
        votes.add(settings.multiple ? JSON.stringify([row.profile_id, row.emoji]) : row.profile_id);
      }
    }
    return votes.size;
  }
  private async finishSend(client: CommandClient, state: Repost) {
    if (!state.pending) return;
    const result = await client.message.sendEmbed(state.pending.html, {channelId: state.channelId, operationId: state.pending.operationId,
      contentWarning: state.pending.contentWarning});
    if (!validId(result.id)) throw new Error('Invalid starboard repost receipt.');
    state.postId = result.id;
    delete state.pending;
    await writeJson(this.repostFile(client.communityId, state.messageId), state);
  }
  private async renderPost(client: CommandClient, original: Post, sourceChannel: string, count: number, contentWarning = '') {
    const memberId = original.author_profile_id.replace(/^profile05_/, '');
    const author = await client.member.getName(memberId);
    const initials = author.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase() || '?';
    const channels = await this.channelDirectory.load(client);
    const channel = channels.find(row => row.id === sourceChannel)?.name ?? sourceChannel;
    return renderEmbed(StarboardPostEmbed, {memberId, initials, body: original.body || '[Message with attachments]', channel, count, contentWarning});
  }
  async onReaction(event: Event, client: CommandClient) {
    if (![event.channelId, event.messageId].every(validId)) return;
    await this.locked(client.communityId, async () => {
      const settings = await this.settings(client);
      if (!settings.enabled || event.channelId === settings.channelId) return;
      const file = this.repostFile(client.communityId, event.messageId);
      let state = await readJson(file) as Repost | undefined;
      if (state?.pending) await this.finishSend(client, state);
      const count = await this.count(client, event, settings);
      if (count < settings.threshold) {
        if (!settings.removeBelow || !state?.postId) return;
        await this.remove(client, state);
        return;
      }
      if (state?.postId) return;
      if (!await client.permission.can('sendEmbed', {channelId: settings.channelId})) return;
      const original = await this.post(client, event.channelId, event.messageId);
      if (!original || original.author_profile_id === `profile05_${client.authorId}`) return;
      const html = await this.renderPost(client, original, event.channelId, count);
      state = {sourceChannel: event.channelId, messageId: event.messageId, generation: state?.generation ?? 0, postId: null, channelId: settings.channelId,
        authorId: original.author_profile_id.replace(/^profile05_/, '')};
      state.pending = {html, contentWarning: original.content_warning ?? undefined,
        operationId: await digest(['starboard', client.communityId, event.messageId, state.generation, 'send'])};
      await writeJson(file, state);
      await this.finishSend(client, state);
    });
  }
  private async remove(client: CommandClient, state: Repost) {
    const original = await this.post(client, state.channelId, state.postId!);
    if (original) {
      await client.message.delete(state.postId!, Number(original.revision), {channelId: state.channelId,
        operationId: await digest(['starboard', client.communityId, state.postId, original.revision, 'delete'])});
    }
    state.postId = null; state.generation++;
    await writeJson(this.repostFile(client.communityId, state.messageId), state);
  }
}
