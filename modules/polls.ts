import {SlashCommand, Actions} from '@pulchra/standard-library/commands';
import type {CommandContext, CommandClient, InteractionContext} from './command-context.js';
import {readJson, writeJson, listJsonFiles} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {PollEmbed} from './polls/poll.embed.js';
import {pollResultsPresentation} from './polls/poll.presentation.js';

type Poll = {
  id: string; community: string; channel: string; owner: string; privatePost: string | null;
  publicPost: string | null; resultPost: string | null;
  stage: 'draft' | 'publishing' | 'active' | 'closed';
  question: string; items: string[]; duration: number; unit: string; live: boolean; allowChanges: boolean;
  endsAt: number; votes: Record<string, number>; handledVotes: string[];
  publishHtml?: string; resultHtml?: string;
  setupDismissed?: boolean;
  last?: {id: string; actor: string; source: string; html: string};
};
type Runtime = {client: CommandClient; signal?: AbortSignal; log: (message: string) => void; timers: Map<string, ReturnType<typeof setTimeout>>};
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);
const units: Record<string, number> = {minutes: 60000, hours: 3600000, days: 86400000};
// Use the bot host's local timezone and label it explicitly for other members.
const endTime = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short'});
const bytes = (value: string) => new TextEncoder().encode(value).length;
const boundedText = (value: unknown, limit: number): value is string => typeof value === 'string' && bytes(value) <= limit && !/[\x00-\x1f\x7f]/.test(value);

export class PollsModule {
  readonly interactions = {
    'poll.setup': (context: InteractionContext) => this.interact(context, false),
    'poll.vote': (context: InteractionContext) => this.interact(context, true),
  };
  private locks = new Map<string, Promise<void>>();
  private runtimes = new Map<string, Runtime>();
  constructor(private readonly directory: URL) {}

  private folder(community: string) {
    if (!validId(community)) throw new Error('Invalid poll community.');
    return new URL(`${community}/`, this.directory);
  }
  private file(community: string, poll: string) {
    if (!validId(poll)) throw new Error('Invalid poll ID.');
    return new URL(`${poll}.json`, this.folder(community));
  }
  private save(poll: Poll) {return writeJson(this.file(poll.community, poll.id), poll);}
  private async locked(community: string, poll: string, work: () => Promise<void>) {
    const key = `${community}:${poll}`;
    const pending = (this.locks.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
    this.locks.set(key, pending);
    try {await pending;} finally {if (this.locks.get(key) === pending) this.locks.delete(key);}
  }
  private async operation(poll: Poll, purpose: string) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`morsbot:poll:v1:${poll.community}:${poll.id}:${purpose}`));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  private render(poll: Poll, setup = false, notice = '', item = '') {
    const closed = poll.stage === 'closed';
    const showResults = !setup && (closed || poll.live);
    const total = Object.keys(poll.votes).length;
    const counts = poll.items.map((_, index) => Object.values(poll.votes).filter(choice => choice === index).length);
    let rows = poll.items.map((label, index) => ({index, label, count: showResults ? counts[index] : 0,
      percent: showResults && total ? Math.round(counts[index] / total * 100) : 0, rank: 0}));
    if (showResults) {
      rows.sort((a, b) => b.count - a.count || a.index - b.index);
      rows = rows.map(row => ({...row, rank: rows.findIndex(other => other.count === row.count) + 1}));
    }
    return renderEmbed(PollEmbed, {poll:poll.id, owner:poll.owner, stage:setup ? poll.stage === 'draft' ? 'setup' : 'posted' : closed ? 'results' : 'voting',
      presentation:pollResultsPresentation(showResults ? rows : []),
      question:poll.question, rows, duration:poll.duration, unit:poll.unit, live:poll.live, allowChanges:poll.allowChanges,
      showResults, items:JSON.stringify(poll.items), notice, item,
      endsAt:poll.endsAt ? endTime.format(poll.endsAt) : '',
    });
  }

  @SlashCommand('poll', 'Create a poll with timed voting and optional live rankings')
  @Actions('sendEmbed', 'replyPrivate')
  async poll(context: CommandContext) {
    await this.locked(context.client.communityId, context.id, async () => {
      let poll = await readJson(this.file(context.client.communityId, context.id)) as Poll | undefined;
      if (!poll) {
        poll = {id:context.id, community:context.client.communityId, channel:context.channelId, owner:context.userId,
          privatePost:null, publicPost:null, resultPost:null, stage:'draft', question:'', items:[], duration:1, unit:'hours',
          live:false, allowChanges:false, endsAt:0, votes:{}, handledVotes:[]};
        await this.save(poll);
      }
      await context.replyPrivate({text:'', embedHtml:await this.render(poll, true)});
    });
  }

  private async commit(context: InteractionContext, poll: Poll, html: string) {
    poll.last = {id:context.id, actor:context.userId, source:context.source.post_id, html};
    await this.save(poll);
    await context.update(html);
  }

  private async interact(context: InteractionContext, voting: boolean) {
    const id = context.options.poll;
    if (!validId(id)) return;
    await this.locked(context.client.communityId, id, async () => {
      const poll = await readJson(this.file(context.client.communityId, id)) as Poll | undefined;
      if (!poll || poll.id !== id || poll.community !== context.client.communityId || poll.channel !== context.channelId) return;
      if (voting ? !poll.publicPost || context.source.post_id !== poll.publicPost
        : context.userId !== poll.owner || (poll.privatePost !== null && context.source.post_id !== poll.privatePost)) return;
      if (poll.last?.id === context.id && poll.last.actor === context.userId && poll.last.source === context.source.post_id) {
        await context.update(poll.last.html); return;
      }
      if (voting) {
        const ending = context.options.step === 'end';
        // Public cards are shared; enforce creator ownership on the server.
        if (ending && context.userId !== poll.owner) return;
        // The deadline is authoritative even when the timer or network is delayed.
        if (poll.stage === 'active' && (ending || Date.now() >= poll.endsAt) || ending && poll.stage === 'closed') {
          try {await this.close(poll, context.client);}
          catch (error) {this.schedule(poll, true); throw error;}
        }
        if (poll.stage !== 'active') {await this.commit(context, poll, await this.render(poll)); return;}
        const choice = context.options.choice;
        if (!Number.isInteger(choice) || Number(choice) < 0 || Number(choice) >= poll.items.length || context.userId === context.client.authorId) return;
        if (!poll.handledVotes.includes(context.id)) {
          if (poll.allowChanges || !Object.hasOwn(poll.votes, context.userId)) poll.votes[context.userId] = Number(choice);
          poll.handledVotes.push(context.id);
        }
        await this.commit(context, poll, await this.render(poll));
        return;
      }
      if (context.options.step !== 'start') return;
      poll.privatePost ??= context.source.post_id;
      if (poll.stage !== 'draft') {
        try {
          if (poll.stage === 'publishing') await this.publish(poll, context.client);
          await this.dismissSetup(poll, context.client);
        } catch (error) {this.schedule(poll, true); throw error;}
        return;
      }
      const options = context.options;
      // Treat the final local configuration as untrusted, including its option list.
      if (!boundedText(options.question, 200)
          || (options.item !== undefined && !boundedText(options.item, 100))
          || !Number.isSafeInteger(options.duration) || Number(options.duration) < 1 || Number(options.duration) > 43200
          || typeof options.unit !== 'string' || !Object.hasOwn(units, options.unit)
          || typeof options.live !== 'boolean' || typeof options.allow_changes !== 'boolean') {
        await context.update([{target:'notice', text:'Enter a question, short options, and a whole-number duration.'}]); return;
      }
      let items: string[];
      try {
        if (!boundedText(options.items, 4096)) throw new Error();
        const parsed = JSON.parse(options.items);
        if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 10
            || parsed.some(item => !boundedText(item, 100) || !item.trim())) throw new Error();
        items = parsed.map(item => item.trim());
        if (new Set(items.map(item => item.toLowerCase())).size !== items.length) throw new Error();
      } catch {
        await context.update([{target:'notice', text:'Add 2 to 10 distinct options of at most 100 UTF-8 bytes each.'}]); return;
      }
      const duration = Number(options.duration) * units[options.unit];
      let notice = '';
      if (!options.question.trim()) notice = 'Enter the poll question.';
      else if (typeof options.item === 'string' && options.item.trim() && !items.some(item => item.toLowerCase() === String(options.item).trim().toLowerCase())) notice = 'Choose Add to include the pending option, or clear it before starting.';
      else if (!Number.isSafeInteger(duration) || duration < 60000 || duration > 30 * 86400000) notice = 'Choose a duration between 1 minute and 30 days.';
      else if (!await context.client.permission.can('sendEmbed', {channelId:poll.channel})) notice = 'I need permission to post embeds in this channel.';
      if (notice) {
        await context.update(await this.render({...poll, question:options.question, items, duration:Number(options.duration), unit:options.unit,
          live:options.live, allowChanges:options.allow_changes}, true, notice, typeof options.item === 'string' ? options.item : ''));
        return;
      }
      Object.assign(poll, {question:options.question.trim(), items, duration:options.duration, unit:options.unit,
        live:options.live, allowChanges:options.allow_changes, stage:'publishing', endsAt:Date.now() + duration});
      poll.publishHtml = await this.render(poll);
      await this.save(poll);
      try {await this.publish(poll, context.client); await this.dismissSetup(poll, context.client);}
      catch (error) {this.schedule(poll, true); throw error;}
    });
  }

  private async dismissSetup(poll: Poll, client: CommandClient) {
    if (!poll.privatePost || poll.setupDismissed) return;
    await client.message.dismissPrivateReply(poll.privatePost, {channelId:poll.channel, originalCallId:poll.id, operationId:await this.operation(poll, 'dismiss-setup')});
    poll.setupDismissed = true;
    await this.save(poll);
  }

  private async publish(poll: Poll, client: CommandClient) {
    const receipt = await client.message.sendEmbed(poll.publishHtml!, {channelId:poll.channel, operationId:await this.operation(poll, 'publish')});
    poll.publicPost = receipt.id; poll.stage = 'active'; delete poll.publishHtml;
    await this.save(poll);
    this.schedule(poll);
  }

  private async close(poll: Poll, client: CommandClient) {
    if (poll.resultPost) return;
    if (poll.stage === 'active') {
      poll.stage = 'closed'; poll.resultHtml = await this.render(poll);
      await this.save(poll);
    }
    const receipt = await client.message.sendEmbed(poll.resultHtml!, {channelId:poll.channel, operationId:await this.operation(poll, 'results')});
    await this.save({...poll, resultPost:receipt.id});
    poll.resultPost = receipt.id;
    const runtime = this.runtimes.get(poll.community);
    clearTimeout(runtime?.timers.get(poll.id));
    runtime?.timers.delete(poll.id);
  }

  // Called once at bot readiness. Timers resume from disk and stop with the runtime.
  async start(client: CommandClient, {signal, log = () => {}}: {signal?: AbortSignal; log?: (message: string) => void} = {}) {
    const previous = this.runtimes.get(client.communityId);
    if (previous) for (const timer of previous.timers.values()) clearTimeout(timer);
    const runtime: Runtime = {client, signal, log, timers:new Map()};
    this.runtimes.set(client.communityId, runtime);
    signal?.addEventListener('abort', () => {
      for (const timer of runtime.timers.values()) clearTimeout(timer);
      if (this.runtimes.get(client.communityId) === runtime) this.runtimes.delete(client.communityId);
    }, {once:true});
    if (signal?.aborted) return;
    for (const file of await listJsonFiles(this.folder(client.communityId))) {
      const poll = await readJson(file) as Poll;
      if (poll.community !== client.communityId || !validId(poll.id) || poll.stage === 'draft'
          || poll.resultPost && (!poll.privatePost || poll.setupDismissed)) continue;
      await this.runScheduled(poll.id, runtime);
    }
  }

  private schedule(poll: Poll, retry = false) {
    const runtime = this.runtimes.get(poll.community);
    if (!runtime || runtime.signal?.aborted || poll.resultPost && (!poll.privatePost || poll.setupDismissed)) return;
    clearTimeout(runtime.timers.get(poll.id));
    const delay = retry ? 30000 : Math.min(2147483647, Math.max(0, poll.endsAt - Date.now()));
    const timer = setTimeout(() => {runtime.timers.delete(poll.id); void this.runScheduled(poll.id, runtime);}, delay);
    // Node timer handles support unref; keep the component types browser-compatible.
    (timer as unknown as {unref?: () => void}).unref?.();
    runtime.timers.set(poll.id, timer);
  }

  private async runScheduled(id: string, runtime: Runtime) {
    await this.locked(runtime.client.communityId, id, async () => {
      if (runtime.signal?.aborted || this.runtimes.get(runtime.client.communityId) !== runtime) return;
      let poll: Poll | undefined;
      try {
        poll = await readJson(this.file(runtime.client.communityId, id)) as Poll | undefined;
        if (!poll || poll.stage === 'draft' || poll.resultPost && (!poll.privatePost || poll.setupDismissed)) return;
        if (poll.stage === 'publishing') await this.publish(poll, runtime.client);
        if (poll.stage === 'closed' || Date.now() >= poll.endsAt) await this.close(poll, runtime.client);
        else this.schedule(poll);
        await this.dismissSetup(poll, runtime.client);
      } catch (error) {
        if (runtime.signal?.aborted) return;
        runtime.log(`Poll delivery failed; retrying in 30 seconds: ${error instanceof Error ? error.message : 'Unknown error'}`);
        if (poll) this.schedule(poll, true);
      }
    });
  }
}
