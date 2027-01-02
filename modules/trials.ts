import {SlashCommand, RequiresPermissions, Actions, Option, permissionMask} from '@pulchra/standard-library/commands';
import type {CommandClient, CommandContext, InteractionContext} from './command-context.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {ChannelDirectory} from './shared/channel-selector/directory.js';
import {CategoryDirectory} from './shared/category-selector/directory.js';
import {trialsSettingsScript} from './trials/settings.script.js';
import {UserDirectory} from './shared/user-selector/directory.js';
import {TrialSettingsEmbed} from './trials/settings.embed.js';
import {TrialCaseEmbed} from './trials/case.embed.js';

const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && !/^0+$/.test(v);
const digest = async (...values: unknown[]) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(values)))), b => b.toString(16).padStart(2, '0')).join('');
const minutes = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= 43200;
const pageSize = 2;
const verdictChoices = [{value: 'guilty', label: 'Guilty'}, {value: 'not_guilty', label: 'Not guilty'}];
const punishments = [
  {value: 'mute_3d', label: 'Mute for 3 days'},
  {value: 'mute_1d', label: 'Mute for 1 day'},
  {value: 'warning', label: 'Formal warning'},
];
type Stage = 'review' | 'opening' | 'verdict' | 'punishment' | 'applying' | 'completed' | 'dismissed';
const labels: Record<Stage, string> = {review: 'Awaiting review', opening: 'Opening trial', verdict: 'Verdict round', punishment: 'Punishment round', applying: 'Applying punishment (retries automatically)', completed: 'Completed', dismissed: 'Dismissed'};
type Delivery = {key: string; channel: string; html: string; post?: string};
type Trial = {
  id: string; number: number; accuser: string; accused: string; description: string;
  category: string; reviewChannel: string; channel: string; stage: Stage; endsAt: number;
  verdictMinutes: number; punishmentMinutes: number;
  verdict: Record<string, string>; punishment: Record<string, string>; handled: string[];
  outcome: string; resultRound?: 'verdict' | 'punishment'; reviewer?: string;
  deliveries: Delivery[]; create?: Record<string, unknown>;
  selected?: string; application?: Record<string, unknown>; applicationAttempt?: number; applicationError?: string;
};
type State = {version: 1; enabled: boolean; category: string; reviewChannel: string; verdictMinutes: number; punishmentMinutes: number; revision: number; next: number; cases: Record<string, Trial>};
type Runtime = {client: CommandClient; signal?: AbortSignal; log: (message: string) => void; timer?: ReturnType<typeof setTimeout>};

export class TrialsModule {
  readonly interactions = {
    'trial.manage': (context: InteractionContext) => this.update(context),
    'trial.review': (context: InteractionContext) => this.review(context),
    'trial.vote': (context: InteractionContext) => this.vote(context),
  };
  private channels = new ChannelDirectory();
  private categories = new CategoryDirectory();
  private users = new UserDirectory();
  private locks = new Map<string, Promise<void>>();
  private runtimes = new Map<string, Runtime>();
  constructor(private readonly directory: URL, private readonly now: () => number = Date.now) {}
  invalidateChannels(client: Pick<CommandClient, 'communityId'>) {this.channels.invalidate(client); this.categories.invalidate(client);}
  private file(client: CommandClient) {
    if (!validId(client.communityId)) throw new Error('Invalid trial community.');
    return new URL(`${client.communityId}/state.json`, this.directory);
  }
  private async read(client: CommandClient): Promise<State> {
    const state = await readJson(this.file(client)) as State | undefined;
    if (state === undefined) return {version: 1, enabled: false, category: '', reviewChannel: '', verdictMinutes: 1440, punishmentMinutes: 720, revision: 0, next: 1, cases: {}};
    if (state.version !== 1 || typeof state.enabled !== 'boolean' || !(state.category === '' || validId(state.category))
      || !(state.reviewChannel === '' || validId(state.reviewChannel)) || !minutes(state.verdictMinutes) || !minutes(state.punishmentMinutes)
      || !Number.isSafeInteger(state.revision) || !Number.isSafeInteger(state.next) || !state.cases) throw new Error('Invalid Trials state.');
    for (const [id, trial] of Object.entries(state.cases)) {
      if (!validId(id) || trial.id !== id || !validId(trial.accuser) || !validId(trial.accused) || !validId(trial.reviewChannel)
        || !Object.hasOwn(labels, trial.stage) || !Array.isArray(trial.deliveries) || !Array.isArray(trial.handled)
        || !trial.verdict || !trial.punishment || !Number.isSafeInteger(trial.endsAt)) throw new Error('Invalid saved trial.');
    }
    return state;
  }
  private save(client: CommandClient, state: State) {return writeJson(this.file(client), state);}
  private async locked(client: CommandClient, work: () => Promise<void>) {
    const key = client.communityId, pending = (this.locks.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
    this.locks.set(key, pending);
    try {await pending;} finally {if (this.locks.get(key) === pending) this.locks.delete(key);}
  }
  private async settings(client: CommandClient, state: State, notice = '', page = 0) {
    const active = Object.values(state.cases).filter(t => t.stage !== 'completed' && t.stage !== 'dismissed').sort((a, b) => b.number - a.number);
    page = Math.max(0, Math.min(Number.isSafeInteger(page) ? page : 0, Math.ceil(active.length / pageSize) - 1));
    let picker = {};
    try {
      const [category, channel] = await Promise.all([
        this.categories.data(client, state.category), this.channels.data(client, state.reviewChannel)
      ]);
      picker = {...channel, categoryDirectoryVersion: category.directoryVersion,
        categoryChoice: category.choice, categoryLabel: category.categoryLabel,
        script: trialsSettingsScript((await this.channels.load(client)).map(c => c.name), (await this.categories.load(client)).map(c => c.name))};
    }
    catch {notice ||= 'Channel directory unavailable. Reopen /trial to retry.';}
    return renderEmbed(TrialSettingsEmbed, {...picker, enabled: state.enabled, categoryId: state.category, channelId: state.reviewChannel,
      verdictMinutes: state.verdictMinutes, punishmentMinutes: state.punishmentMinutes, revision: String(state.revision), notice, page,
      hasPrevious: page > 0, hasNext: (page + 1) * pageSize < active.length,
      cases: active.slice(page * pageSize, (page + 1) * pageSize).map(t => ({id: t.id, number: t.number, accused: t.accused, stage: t.stage, label: labels[t.stage]}))});
  }
  private card(trial: Trial, notice = '', receipt = false) {
    const round = trial.stage === 'punishment' || trial.resultRound === 'punishment' ? 'punishment' : 'verdict';
    const votes = trial[round], choices = round === 'punishment' ? punishments : verdictChoices;
    return renderEmbed(TrialCaseEmbed, {trial: trial.id, number: trial.number, accuser: trial.accuser, accused: trial.accused,
      description: trial.description, stage: receipt ? 'receipt' : trial.stage, label: labels[trial.stage], outcome: trial.outcome, notice,
      endsAt: trial.endsAt ? new Date(trial.endsAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '',
      total: Object.keys(votes).length, choices: choices.map(choice => ({...choice, count: Object.values(votes).filter(v => v === choice.value).length}))});
  }
  @SlashCommand('trial', 'Configure Trials, review complaints and manage active rounds')
  @RequiresPermissions('administrator')
  @Actions('sendEmbed', 'replyPrivate')
  async manage(context: CommandContext) {
    await context.replyPrivate({text: 'Trials settings.', embedHtml: await this.settings(context.client, await this.read(context.client))});
  }
  @SlashCommand('trial complain', 'Submit a complaint for staff review')
  @Actions('replyPrivate')
  @Option('accused', {description: 'Choose the accused member', type: 'user', required: true})
  @Option('description', {description: 'Describe the complaint (up to 2,000 UTF-8 bytes)', required: true})
  async complain(context: CommandContext) {
    await this.locked(context.client, async () => {
      const state = await this.read(context.client);
      let trial = state.cases[context.id];
      if (!trial) {
        if (!state.enabled) {await context.replyPrivate('Trials are disabled.'); return;}
        const description = context.options.description;
        if (typeof description !== 'string' || !description.trim() || new TextEncoder().encode(description).length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(description)) {
          await context.replyPrivate('Enter a complaint between 1 and 2,000 UTF-8 bytes.'); return;
        }
        this.users.invalidate(context.client);
        const query = String(context.options.accused ?? '').trim().replace(/^@/, '').replace(/^profile05_/, '');
        const matches = (await this.users.load(context.client)).filter(user => user.id === query || user.name === query);
        if (matches.length !== 1 || [context.userId, context.client.authorId].includes(matches[0].id)) {
          await context.replyPrivate('Choose another active member from the picker.'); return;
        }
        this.invalidateChannels(context.client);
        if (!(await this.channels.load(context.client)).some(c => c.id === state.reviewChannel)
          || !(await this.categories.load(context.client)).some(c => c.id === state.category)
          || !await context.client.permission.can('sendEmbed', {channelId: state.reviewChannel})) {
          await context.replyPrivate('Trials need an accessible review channel and category. Ask an administrator to update /trial.'); return;
        }
        trial = {id: context.id, number: state.next++, accuser: context.userId, accused: matches[0].id, description: description.trim(),
          category: state.category, reviewChannel: state.reviewChannel, channel: '', stage: 'review', endsAt: 0,
          verdictMinutes: state.verdictMinutes, punishmentMinutes: state.punishmentMinutes, verdict: {}, punishment: {}, handled: [], outcome: '', deliveries: []};
        state.cases[trial.id] = trial;
        await this.queue(trial, 'review', trial.reviewChannel);
        await this.save(context.client, state);
      }
      await this.deliver(context.client, state, trial);
      await context.replyPrivate(`Your complaint was submitted for review as Trial #${trial.number}.`);
    });
  }
  private async queue(trial: Trial, key: string, channel: string) {
    if (!trial.deliveries.some(d => d.key === key)) trial.deliveries.push({key, channel, html: await this.card(trial)});
  }
  // Store immutable operation bodies before sending; a lost receipt can be retried after restart.
  private async deliver(client: CommandClient, state: State, trial: Trial) {
    try {
      if (trial.stage === 'opening') {
        const receipt = await client.community.command(trial.create!) as {kind: string; args?: {receipt?: {operation_id?: string; channel_id?: string}}};
        const args = trial.create!.args as {operation_id: string};
        const channel = receipt.args?.receipt?.channel_id;
        if (receipt.kind !== 'committed' || receipt.args?.receipt?.operation_id !== args.operation_id ||
          !channel || !/^channel05_[a-f0-9]{64}$/.test(channel)) throw new Error('Trial channel creation could not be confirmed.');
        trial.channel = channel.slice(10);
        trial.stage = 'verdict'; trial.endsAt = this.now() + trial.verdictMinutes * 60000;
        await this.queue(trial, 'verdict', trial.channel);
        await this.save(client, state);
        this.channels.invalidate(client);
      }
      if (trial.stage === 'applying') await this.applyPunishment(client, state, trial);
      for (const delivery of trial.deliveries) {
        if (delivery.post) continue;
        const receipt = await client.message.sendEmbed(delivery.html, {channelId: delivery.channel, operationId: await digest('trial', client.communityId, trial.id, delivery.key)});
        delivery.post = receipt.id;
        await this.save(client, state);
      }
      this.schedule(client, state);
    } catch (error) {this.schedule(client, state, true); throw error;}
  }
  private async capabilities(client: CommandClient) {
    const result = await client.permission.admin({kind: 'capabilities'}) as {kind: string; policy_revision?: string; effective_permissions?: string};
    if (result.kind !== 'capabilities' || !/^\d+$/.test(result.policy_revision ?? '') || !/^\d+$/.test(result.effective_permissions ?? '')) throw new Error('Could not read bot moderation permissions.');
    return {policy: result.policy_revision!, permissions: BigInt(result.effective_permissions!)};
  }
  private async applyPunishment(client: CommandClient, state: State, trial: Trial) {
    try {
      if (!trial.application) {
        const access = await this.capabilities(client);
        const required = BigInt(permissionMask([trial.selected === 'warning' ? 'warnMembers' : 'restrictMembers']));
        if ((access.permissions & required) !== required) throw new Error('Grant the bot Warn members and Restrict members to apply trial punishments.');
        // Native restrictions expire themselves, including while this bot is offline.
        const muteMask = permissionMask(['sendMessages', 'manageOwnReactions', 'joinCalls', 'shareMedia']);
        if(trial.selected!=='warning' && (access.permissions & BigInt(muteMask))!==BigInt(muteMask)){
          throw new Error('The bot needs the messaging, reaction, call and media permissions this mute restricts.');
        }
        const action = trial.selected === 'warning' ? {kind: 'warning'} : {kind: 'restriction', channel: null,
          denied: muteMask,
          duration_seconds: trial.selected === 'mute_3d' ? '259200' : '86400'};
        trial.application = {kind: 'apply_punishment', operation_id: await digest('trial-punishment', client.communityId, trial.id, trial.applicationAttempt ?? 0),
          action_id: await digest('trial-action', client.communityId, trial.id), report_id: null, expected_head: null, subject: trial.accused,
          expected_policy_revision: access.policy, action, reason: `Trial #${trial.number}: ${punishments.find(p => p.value === trial.selected)!.label}`,
          private_note: `Community vote in trial-${trial.number}.`, default: null};
        await this.save(client, state);
      }
      const result = await client.member.membership(trial.application) as {kind: string; code?: string; operation_id?: string; action_id?: string};
      if (result.kind === 'error' && result.code === 'conflict') {
        // This request was rejected. Refresh its policy revision on the next attempt.
        delete trial.application; trial.applicationAttempt = (trial.applicationAttempt ?? 0) + 1;
        await this.save(client, state);
      }
      if (result.kind !== 'action_saved' || result.operation_id !== trial.application?.operation_id || result.action_id !== trial.application?.action_id) {
        throw new Error(`Punishment application not confirmed (${result.code ?? 'invalid receipt'}).`);
      }
      trial.stage = 'completed'; delete trial.applicationError;
      trial.outcome = `Applied automatically: ${punishments.find(p => p.value === trial.selected)!.label}.`;
      await this.queue(trial, 'result', trial.channel);
      await this.queue(trial, 'review-result', trial.reviewChannel);
      await this.save(client, state);
    } catch (error) {
      trial.applicationError = (error as Error).message;
      trial.outcome = 'Punishment application is pending. The bot will retry automatically; staff can check its moderation permissions.';
      await this.queue(trial, 'application-pending', trial.reviewChannel);
      await this.save(client, state);
      // Deliver the pending notice even when applying the punishment is blocked.
      const delivery = trial.deliveries.find(d => d.key === 'application-pending')!;
      if (!delivery.post) {
        const receipt = await client.message.sendEmbed(delivery.html, {channelId: delivery.channel, operationId: await digest('trial', client.communityId, trial.id, delivery.key)});
        delivery.post = receipt.id; await this.save(client, state);
      }
      throw error;
    }
  }
  private async finish(client: CommandClient, state: State, trial: Trial, dismiss = '') {
    if (dismiss) {trial.stage = 'dismissed'; trial.outcome = dismiss; trial.endsAt = 0;}
    else if (trial.stage === 'verdict') {
      const guilty = Object.values(trial.verdict).filter(v => v === 'guilty').length;
      const innocent = Object.values(trial.verdict).filter(v => v === 'not_guilty').length;
      trial.outcome = `${guilty} guilty / ${innocent} not guilty. `;
      if (guilty > innocent) {
        trial.stage = 'punishment'; trial.endsAt = this.now() + trial.punishmentMinutes * 60000;
        trial.outcome += 'Guilty. Punishment voting is open.';
        await this.queue(trial, 'punishment', trial.channel);
      } else {
        trial.stage = 'completed'; trial.resultRound = 'verdict'; trial.endsAt = 0;
        trial.outcome += 'Not guilty. Ties and no votes do not establish guilt. No punishment.';
      }
    } else if (trial.stage === 'punishment') {
      const counts = punishments.map(p => ({...p, count: Object.values(trial.punishment).filter(v => v === p.value).length}));
      const highest = Math.max(...counts.map(c => c.count)), winners = counts.filter(c => c.count === highest);
      trial.stage = 'completed'; trial.resultRound = 'punishment'; trial.endsAt = 0;
      trial.outcome = highest === 0 ? 'No punishment votes. No punishment selected.' : winners.length > 1
        ? `Punishment vote tied: ${winners.map(w => w.label).join(', ')}. Staff must resolve the tie; no punishment applied.`
        : `Selected punishment: ${winners[0].label}. Applying automatically.`;
      if (highest > 0 && winners.length === 1) {trial.selected = winners[0].value; trial.stage = 'applying';}
    }
    if (trial.stage === 'completed' || trial.stage === 'dismissed') {
      if (trial.channel) await this.queue(trial, 'result', trial.channel);
      await this.queue(trial, 'review-result', trial.reviewChannel);
    }
    await this.save(client, state);
    await this.deliver(client, state, trial);
  }
  private async act(context: InteractionContext, state: State, trial: Trial): Promise<string> {
    if (context.options.stage !== trial.stage) return 'This trial has changed. The current stage is shown below.';
    const step = context.options.step;
    if (step === 'end' && ['review', 'verdict', 'punishment'].includes(trial.stage)) {
      trial.reviewer = context.userId;
      await this.finish(context.client, state, trial, 'Ended early by staff. No punishment.'); return 'Trial ended.';
    }
    if (trial.stage === 'review' && step === 'reject') {
      trial.reviewer = context.userId;
      await this.finish(context.client, state, trial, 'Complaint rejected by staff.'); return 'Complaint rejected.';
    }
    if (trial.stage === 'review' && step === 'approve') {
      if (!state.enabled) return 'Trials are disabled. Enable the module before approving complaints.';
      this.categories.invalidate(context.client);
      if (!(await this.categories.load(context.client)).some(c => c.id === state.category)) return 'Choose an existing trial category in /trial first.';
      trial.category = state.category;
      trial.verdictMinutes = state.verdictMinutes; trial.punishmentMinutes = state.punishmentMinutes;
      trial.channel = await digest('trial-channel', context.client.communityId, trial.id);
      trial.create = {kind: 'create_channel', args: {operation_id: `op05_${await digest('trial-create', context.client.communityId, trial.id)}`,
        channel_id: `channel05_${trial.channel}`, channel_group_id: `channel_group05_${trial.category}`,
        name: `trial-${trial.number}`, description: `Trial #${trial.number}`, nsfw: false, minimum_role: 'member'}};
      trial.reviewer = context.userId; trial.stage = 'opening';
      await this.save(context.client, state);
      await this.deliver(context.client, state, trial);
      return `Trial #${trial.number} approved. Voting is in trial-${trial.number}.`;
    }
    if (step === 'advance' && ['verdict', 'punishment'].includes(trial.stage)) {
      try {
        await this.finish(context.client, state, trial);
      } catch (error) {
        // Delivery persisted the pending decision and scheduled its retry.
        if (trial.stage === 'applying' && trial.applicationError) return trial.outcome;
        throw error;
      }
      return 'Round finished using the current votes.';
    }
    return 'This action is unavailable in the current stage.';
  }
  async update(context: InteractionContext) {
    await this.locked(context.client, async () => {
      const state = await this.read(context.client), options = context.options;
      let notice = '';
      if (options.step === 'save') {
        if (options.revision !== String(state.revision)) notice = 'Settings changed. Reopen /trial before saving.';
        else if (typeof options.enabled !== 'boolean' || !minutes(options.verdict_minutes) || !minutes(options.punishment_minutes)) notice = 'Choose whole-minute durations between 1 and 43,200.';
        else {
          try {
            this.invalidateChannels(context.client);
            const [channel, category] = await Promise.all([
              this.channels.resolve(context.client, options), this.categories.resolve(context.client, options)
            ]);
            if (typeof channel !== 'string' || !(channel === '' || (await this.channels.load(context.client)).some(c => c.id === channel))) throw new Error('Choose an existing review channel.');
            if (typeof category !== 'string' || !(category === '' || (await this.categories.load(context.client)).some(c => c.id === category))) throw new Error('Choose an existing trial category.');
            if (options.enabled && (!category || !channel)) throw new Error('Choose a category and review channel before enabling Trials.');
            if (options.enabled) {
              const access = await this.capabilities(context.client), required = BigInt(permissionMask(['manageChannels', 'warnMembers', 'restrictMembers']));
              if ((access.permissions & required) !== required) throw new Error('Grant the bot Manage channels, Warn members and Restrict members before enabling Trials.');
            }
            if (channel && !await context.client.permission.can('sendEmbed', {channelId: channel})) throw new Error('I need permission to post embeds in the review channel.');
            Object.assign(state, {enabled: options.enabled, category, reviewChannel: channel, verdictMinutes: options.verdict_minutes,
              punishmentMinutes: options.punishment_minutes, revision: state.revision + 1});
            await this.save(context.client, state); notice = 'Settings saved. Existing rounds keep their deadlines.';
          } catch (error) {notice = (error as Error).message;}
        }
      } else if (options.step !== 'refresh') {
        const trial = validId(options.trial) ? state.cases[options.trial] : undefined;
        if (trial) notice = await this.act(context, state, trial);
        else notice = 'Trial not found.';
      }
      await context.update(await this.settings(context.client, state, notice, Number(options.page ?? 0)));
    });
  }
  private async review(context: InteractionContext) {
    if (!validId(context.options.trial)) return;
    await this.locked(context.client, async () => {
      const state = await this.read(context.client), trial = state.cases[String(context.options.trial)];
      if (!trial || context.channelId !== trial.reviewChannel || context.source.post_id !== trial.deliveries.find(d => d.key === 'review')?.post) return;
      const notice = await this.act(context, state, trial);
      // The review post is a receipt after approval, never a second voting card.
      await context.update(await this.card(trial, notice, trial.stage !== 'review'));
    });
  }
  private async vote(context: InteractionContext) {
    if (!validId(context.options.trial)) return;
    await this.locked(context.client, async () => {
      const state = await this.read(context.client), trial = state.cases[String(context.options.trial)], round = context.options.stage;
      if (!trial || !['verdict', 'punishment'].includes(String(round)) || context.channelId !== trial.channel
        || context.source.post_id !== trial.deliveries.find(d => d.key === round)?.post) return;
      if (trial.stage === round && this.now() >= trial.endsAt) await this.finish(context.client, state, trial);
      let notice = '';
      if (trial.stage !== round) notice = 'This round is closed. Use the latest trial card.';
      else if ([trial.accuser, trial.accused, context.client.authorId].includes(context.userId)) notice = 'The accuser, accused and bot cannot vote.';
      else if (round === 'punishment' && !Object.hasOwn(trial.verdict, context.userId)) notice = 'Only verdict voters may vote on punishment.';
      else {
        const choices = round === 'verdict' ? verdictChoices : punishments;
        if (!choices.some(choice => choice.value === context.options.choice)) return;
        if (!trial.handled.includes(context.id)) {
          trial[round as 'verdict' | 'punishment'][context.userId] = String(context.options.choice);
          trial.handled.push(context.id);
          await this.save(context.client, state);
        }
        // Refresh counts publicly; never expose individual choices in the shared card.
        await context.update(await this.card(trial)); return;
      }
      await context.replyPrivate({embedHtml: await this.card(trial, notice, true)});
    });
  }
  async start(client: CommandClient, {signal, log = () => {}}: {signal?: AbortSignal; log?: (message: string) => void} = {}) {
    clearTimeout(this.runtimes.get(client.communityId)?.timer);
    const runtime: Runtime = {client, signal, log};
    this.runtimes.set(client.communityId, runtime);
    signal?.addEventListener('abort', () => {
      clearTimeout(runtime.timer);
      if (this.runtimes.get(client.communityId) === runtime) this.runtimes.delete(client.communityId);
    }, {once: true});
    if (!signal?.aborted) await this.run(runtime);
  }
  private schedule(client: CommandClient, state: State, retry = false) {
    const runtime = this.runtimes.get(client.communityId);
    if (!runtime || runtime.signal?.aborted) return;
    clearTimeout(runtime.timer);
    const times = Object.values(state.cases).flatMap(t => t.stage === 'opening' || t.stage === 'applying' || t.deliveries.some(d => !d.post)
      ? [this.now() + 30000] : ['verdict', 'punishment'].includes(t.stage) ? [t.endsAt] : []);
    if (!times.length) return;
    const delay = retry ? 30000 : Math.min(2147483647, Math.max(0, Math.min(...times) - this.now()));
    runtime.timer = setTimeout(() => {void this.run(runtime);}, delay);
    (runtime.timer as unknown as {unref?: () => void}).unref?.();
  }
  private async run(runtime: Runtime) {
    await this.locked(runtime.client, async () => {
      if (runtime.signal?.aborted || this.runtimes.get(runtime.client.communityId) !== runtime) return;
      const state = await this.read(runtime.client);
      let failed = false;
      for (const trial of Object.values(state.cases)) {
        try {
          if (trial.stage === 'opening' || trial.stage === 'applying' || trial.deliveries.some(d => !d.post)) await this.deliver(runtime.client, state, trial);
          if (['verdict', 'punishment'].includes(trial.stage) && this.now() >= trial.endsAt) await this.finish(runtime.client, state, trial);
        } catch (error) {failed = true; runtime.log(`Trial #${trial.number} will retry in 30 seconds: ${(error as Error).message}`);}
      }
      this.schedule(runtime.client, state, failed);
    });
  }
}
