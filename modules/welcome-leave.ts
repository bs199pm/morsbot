import {SlashCommand, Actions, RequiresPermissions} from '@pulchra/standard-library/commands';
import type {CommandContext, CommandClient, InteractionContext} from './command-context.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {WelcomeSettingsEmbed, welcomeChannelResultLimit} from './welcome-leave/settings.embed.js';
import {MemberNoticeEmbed} from './welcome-leave/notice.embed.js';
import {ChannelDirectory} from './shared/channel-selector/directory.js';
import {membershipDuration} from './welcome-leave/duration.js';

type Settings = {welcomeEnabled: boolean; leaveEnabled: boolean; channelId: string | null};
type MemberEvent = {id: string; type: string; entityId?: string};
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);
const memberOrdinal = (count: number | null) => {
  if (count === null || !Number.isSafeInteger(count) || count < 1) return '';
  const suffix = count % 100 >= 11 && count % 100 <= 13 ? 'th' : ({1: 'st', 2: 'nd', 3: 'rd'} as Record<number, string>)[count % 10] ?? 'th';
  return `${count.toLocaleString('en-US')}${suffix}`;
};
const memberNotice = (message: 'welcome' | 'leave', name: string, memberId: string, communityName: string, memberCount: number | null) => ({
  description: message === 'welcome' ? 'Welcome to the community. We are glad you are here!' : 'Thanks for being part of our community. Take care!',
  memberId,
  communityName,
  memberOrdinal: message === 'welcome' ? memberOrdinal(memberCount) : '',
  initials: name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase(),
  leaving: message === 'leave',
});

export class WelcomeLeaveModule {
  private channelDirectory = new ChannelDirectory();
  constructor(private readonly directory: URL) {}

  private file(client: Pick<CommandClient, 'communityId'>) {
    if (!validId(client.communityId)) throw new Error('Invalid community ID for welcome-leave settings.');
    return new URL(`${client.communityId}.json`, this.directory);
  }

  async settings(client: Pick<CommandClient, 'communityId'>): Promise<Settings> {
    const value = await readJson(this.file(client));
    if (value === undefined) return {welcomeEnabled: false, leaveEnabled: false, channelId: null};
    const saved = value as Settings & {enabled?: boolean};
    // Read the previous single toggle once into the new shape. Future saves use only the separate toggles.
    const legacy = saved && saved.welcomeEnabled === undefined && saved.leaveEnabled === undefined;
    const welcomeEnabled = legacy ? saved.enabled : saved?.welcomeEnabled;
    const leaveEnabled = legacy ? saved.enabled : saved?.leaveEnabled;
    if (!saved || typeof welcomeEnabled !== 'boolean' || typeof leaveEnabled !== 'boolean'
        || !(saved.channelId === null || validId(saved.channelId))
        || ((welcomeEnabled || leaveEnabled) && saved.channelId === null)) throw new Error('Invalid welcome-leave settings file.');
    return {welcomeEnabled, leaveEnabled, channelId: saved.channelId};
  }

  invalidateChannels(client: Pick<CommandClient, 'communityId'>) {this.channelDirectory.invalidate(client);}


  private async card(client: CommandClient, notice = '', query = '') {
    const settings = await this.settings(client);
    let picker = {};
    try {picker = await this.channelDirectory.data(client, settings.channelId, welcomeChannelResultLimit);}
    catch {notice ||= 'Channels unavailable. Reopen /welcome_leave manage to retry.';}
    return renderEmbed(WelcomeSettingsEmbed, {...settings, ...picker, notice, query});
  }

  @SlashCommand('welcome_leave manage', 'Manage welcome and goodbye notifications')
  @RequiresPermissions('administrator')
  @Actions('sendEmbed', 'replyPrivate')
  async manage(context: CommandContext) {
    await context.replyPrivate({text: 'Welcome & goodbye settings.', embedHtml: await this.card(context.client)});
  }

  async save(context: InteractionContext) {
    const respond = async (notice: string) => context.update([{target: 'notice', text: notice}]);
    const settings = await this.settings(context.client);
    const {message, enabled} = context.options;
    if ((message !== undefined || enabled !== undefined)
        && (!['welcome', 'leave'].includes(String(message)) || typeof enabled !== 'boolean')) {
      await respond('Choose a welcome or leave message and an enabled state.'); return;
    }
    const welcomeEnabled = message === 'welcome' ? enabled as boolean : settings.welcomeEnabled;
    const leaveEnabled = message === 'leave' ? enabled as boolean : settings.leaveEnabled;
    let channelId;
    try {channelId = await this.channelDirectory.resolve(context.client, context.options) || null;}
    catch (error) {await respond(error instanceof Error ? error.message : 'Channels unavailable. Try saving again.'); return;}
    if (channelId !== null && !validId(channelId)) {
      await respond('Select a channel using /welcome_leave manage.'); return;
    }
    if ((welcomeEnabled || leaveEnabled) && !channelId) {
      await respond('First select a channel where I can post embeds.'); return;
    }
    if (channelId && (enabled === true || channelId !== settings.channelId) && !await context.client.permission.can('sendEmbed', {channelId})) {
      await respond('I need View channels, Send messages and Share media in that channel.'); return;
    }
    await writeJson(this.file(context.client), {welcomeEnabled, leaveEnabled, channelId});
    const query = typeof context.options.query === 'string' ? context.options.query : '';
    await context.update(await this.card(context.client, 'Saved.', query));
  }

  async preview(context: InteractionContext) {
    const message = context.options.message;
    if (message !== 'welcome' && message !== 'leave') return;
    let name = 'Sample member';
    try {
      const displayName = await context.client.member.getName(context.userId);
      if (displayName.trim() && displayName !== context.userId) name = displayName;
    } catch { /* A preview can still show an example if the member directory is unavailable. */ }
    const communityName = await context.client.community.getName().catch(() => '');
    const memberCount = message === 'welcome' ? await context.client.community.getMemberCount().catch(() => null) : null;
    const notice = memberNotice(message, name, context.userId, communityName, memberCount);
    const admissionTime = message === 'leave' ? await context.client.member.getAdmissionTime(context.userId).catch(() => null) : null;
    const duration = membershipDuration(admissionTime, Date.now());
    await context.replyPrivate({embedHtml: await renderEmbed(MemberNoticeEmbed, {...notice, duration})});
  }

  async onMemberChange(event: MemberEvent, client: CommandClient) {
    if (!['member.joined', 'member.left'].includes(event.type) || !validId(event.entityId) || !validId(event.id)) return;
    const settings = await this.settings(client);
    const joined = event.type === 'member.joined';
    if (!(joined ? settings.welcomeEnabled : settings.leaveEnabled) || !settings.channelId) return;
    if (!await client.permission.can('sendEmbed', {channelId: settings.channelId})) return;
    const name = await client.member.getName(event.entityId);
    const communityName = await client.community.getName().catch(() => '');
    const memberCount = joined ? await client.community.getMemberCount().catch(() => null) : null;
    const notice = memberNotice(joined ? 'welcome' : 'leave', name, event.entityId, communityName, memberCount);
    const admissionTime = !joined ? await client.member.getAdmissionTime(event.entityId).catch(() => null) : null;
    const duration = membershipDuration(admissionTime, Date.now());
    await client.message.sendEmbed(await renderEmbed(MemberNoticeEmbed, {...notice, duration}), {
      channelId: settings.channelId, operationId: event.id,
    });
  }
}
