import {SlashCommand, RequiresPermissions, Actions} from '@pulchra/standard-library/commands';
import type {CommandContext, InteractionContext, CommandClient} from './command-context.js';
import {readJson} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {parseSetup} from './community-builder/config.js';
import {CommunitySync, sections, type Section, type Snapshot} from './community-builder/sync.js';
import {CommunityEmbed} from './community-builder/settings.embed.js';
import {communityPresentation} from './community-builder/settings.presentation.js';


type ResetPlan = {token: string; community: string; user: string; post: string; channel: string; expires: number; state: Snapshot};
export class CommunityBuilderModule {
  private busy = new Set<string>();
  private resets = new Map<string, ResetPlan>();
  constructor(private readonly file: URL, private readonly uploads = new URL('../../.morsbot/modules/community-builder/emojis/', import.meta.url)) {}
  async card(client: CommandClient, notice = '', expiresAt = Date.now() + 60000) {
    const data: Partial<CommunityEmbed> = {notice};
    try {
      const setup = parseSetup(await readJson(this.file));
      const baseline = await new CommunitySync(client, setup, this.file, expiresAt, this.uploads).assess();
      data.rows = sections.filter(section => (section !== 'community' || setup.community !== undefined)
        && (section !== 'rules' || setup.rulesAndTerms !== undefined)
        && (section !== 'moderation' || setup.moderation !== undefined)).map(section => ({section,
        title: section === 'rules' ? 'Rules & Terms' : section[0].toUpperCase() + section.slice(1), metric: baseline[section],
        note: section === 'emojis' && setup.emojis.length ? 'Add missing names; existing images are kept.'
          : section === 'soundbites' && setup.soundbites?.length ? 'Add missing names; existing clips are kept. Audio uses the first 10 seconds.' : ''}));
    } catch (error) {
      const reason = error instanceof SyntaxError ? 'The file is not valid JSON.' : (error as Error).message;
      data.notice = `${notice ? `${notice} ` : ''}Check setup.json: ${reason}`;
      data.valid = false;
    }
    data.presentation = communityPresentation(data.rows ?? []);
    return renderEmbed(CommunityEmbed, data);
  }
  @SlashCommand('community', 'Sync community settings, roles, channels, emojis, soundbites and moderation from setup.json')
  @RequiresPermissions('administrator')
  @Actions('sendEmbed', 'replyPrivate')
  async manage(context: CommandContext) {
    const card = this.card(context.client, '', context.expiresAt);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const initial = await Promise.race([card, new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 1500);
    })]).finally(() => clearTimeout(timer));
    if (initial !== null) {
      await context.replyPrivate({text: 'Community builder', embedHtml: initial});
      return;
    }
    const {id} = await context.replyPrivate('Checking community settings…');
    await context.client.message.editPrivateReply(id, id, {text: 'Community builder', embedHtml: await card},
      {channelId: context.channelId, operationId: context.id});
  }
  async sync(context: InteractionContext) {
    const section = context.options.section;
    const key = context.client.communityId;
    if (this.busy.has(key)) {await context.update([{target: 'community-status', text: 'A sync is already running. Re-run /community after it finishes.'}]); return;}
    this.busy.add(key);
    let work: CommunitySync | undefined, notice = '', output: string | undefined;
    try {
      if (section === 'review-reset') {
        work = new CommunitySync(context.client, {categories: [], roles: [], emojis: []}, this.file, context.expiresAt, this.uploads);
        const state = await work.snapshot();
        const keeper = state.channels.find(row => row.channel_id === `channel05_${context.channelId}`);
        if (!keeper) throw new Error('Open /community in the channel you want to keep as general.');
        for (const [token, plan] of this.resets) if (plan.expires <= Date.now() || plan.post === context.source.post_id && plan.community === key) this.resets.delete(token);
        if (this.resets.size >= 128) this.resets.delete(this.resets.keys().next().value!);
        const plan: ResetPlan = {token: crypto.randomUUID(), community: key, user: context.userId, post: context.source.post_id,
          channel: context.channelId, expires: Date.now() + 300000, state};
        this.resets.set(plan.token, plan);
        output = await renderEmbed(CommunityEmbed, {reset: {token: plan.token, keeper: keeper.name,
          channels: state.channels.filter(row => row !== keeper).map(row => row.name), categories: state.groups.map(row => row.name),
          channelNames: state.channels.filter(row => row !== keeper).map(row => row.name).join(', ') || 'None', categoryNames: state.groups.map(row => row.name).join(', ') || 'None'}});
      } else if (section === 'confirm-reset') {
        const token = String(context.options.token ?? ''), plan = this.resets.get(token);
        if (!plan || plan.expires <= Date.now() || plan.community !== key || plan.user !== context.userId
            || plan.post !== context.source.post_id || plan.channel !== context.channelId) throw new Error('Reset confirmation expired or belongs to another card. Review reset again.');
        if (context.options.confirmation !== 'RESET') throw new Error('Type RESET exactly to confirm the deletion. Review reset again.');
        if (!context.client.community.command) throw new Error('Reset is unavailable.');
        this.resets.delete(token);
        work = new CommunitySync(context.client, {categories: [], roles: [], emojis: []}, this.file, context.expiresAt, this.uploads);
        const retained = await work.reset(plan.state, `channel05_${context.channelId}`);
        notice = `Reset verified: one uncategorized general channel in the bot’s visible channel directory. ${work.deleted} items deleted. ${retained ? `${retained} ${retained === 1 ? 'category' : 'categories'} retained because removal was denied.` : 'No categories remain.'}`;
      } else if (section === 'cancel-reset') {
        for (const [token, plan] of this.resets) if (plan.community === key && plan.post === context.source.post_id && plan.user === context.userId) this.resets.delete(token);
        notice = 'Reset cancelled. Nothing deleted.';
      } else if (['all', ...sections].includes(String(section))) {
        const setup = parseSetup(await readJson(this.file));
        work = new CommunitySync(context.client, setup, this.file, context.expiresAt, this.uploads);
        if (section === 'all') await work.runAll();
        else await work.run(section as Section);
        notice = work.summary();
      } else throw new Error('Choose community, rules, categories, channels, roles, permissions, emojis, soundbites or moderation.');
    } catch (error) {
      const problem = error as Error & {status?: number; uncertain?: boolean; permissionSync?: boolean};
      const reason = problem.permissionSync ? problem.message : problem.status === 403 ? 'Permission denied. Check Manage community profile, Manage discoverability for Rules & Terms, Manage channels / Manage roles grants, channel access and role hierarchy.'
        : problem.status === 409 ? 'The community changed during this operation. Read the latest state before trying again.'
        : problem.uncertain ? 'The last write could not be confirmed. Check the current state before trying again.' : problem.message;
      notice = `Stopped. ${reason}`;
    } finally {this.busy.delete(key);}
    await context.update(output ?? await this.card(context.client, notice, context.expiresAt));
  }
}
