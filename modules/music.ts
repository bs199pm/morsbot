import {SlashCommand, RequiresPermissions, Actions} from '@pulchra/standard-library/commands';
import type {CommandClient, CommandContext, InteractionContext} from './command-context.js';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import {renderEmbed} from './shared/render-card.js';
import {ChannelDirectory} from './shared/channel-selector/directory.js';
import {MusicSettingsEmbed} from './music/settings.embed.js';
import {createRadioPlayer, type RadioCall, type RadioPlayer} from './music/runtime.mjs';

type Settings = {enabled: boolean; channelId: string};
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && !/^0+$/.test(v);
const revision = async (value: Settings) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))), b => b.toString(16).padStart(2, '0')).join('');

export class MusicModule {
  private channels = new ChannelDirectory();
  private tail: Promise<unknown> = Promise.resolve();
  private active?: {community: string; channel: string; call: RadioCall};
  private player?: Promise<RadioPlayer>;
  inCall = false;
  onCallChanged?: () => void;
  constructor(private directory: URL, private prepare = createRadioPlayer) {}
  private ready(client: CommandClient) {
    return this.player ??= this.prepare(client,{onCallChanged:active=>{
      this.inCall=active;this.onCallChanged?.();
    }}).catch(error => {this.player = undefined; throw error;});
  }
  private async closePlayer() {
    await this.stop();
    const player = this.player; this.player = undefined;
    await (await player)?.close();
  }
  invalidateChannels(client: CommandClient) {this.channels.invalidate(client);}
  private async locked(work: () => Promise<void>) {
    const next = this.tail.catch(() => {}).then(work); this.tail = next; await next;
  }
  private file(community: string) {
    if (!validId(community)) throw new Error('Invalid music community.');
    return new URL(`${community}/settings.json`, this.directory);
  }
  private async settings(client: CommandClient): Promise<Settings> {
    const value = await readJson(this.file(client.communityId)) as Settings | undefined;
    if (value === undefined) return {enabled: false, channelId: ''};
    if (!value || typeof value.enabled !== 'boolean' || !(value.channelId === '' || validId(value.channelId))) throw new Error('Invalid music settings.');
    return value;
  }
  private async card(client: CommandClient, notice = '') {
    const saved = await this.settings(client);
    return renderEmbed(MusicSettingsEmbed, {...saved, ...await this.channels.data(client, saved.channelId), revision: await revision(saved), notice});
  }
  @SlashCommand('music', 'Enable music and configure the default player channel')
  @RequiresPermissions('administrator')
  @Actions('sendEmbed', 'replyPrivate')
  async manage(context: CommandContext) {
    await context.replyPrivate({text: 'Music settings.', embedHtml: await this.card(context.client)});
  }
  async update(context: InteractionContext) {
    await this.locked(async () => {
      const notice = async (text: string) => {await context.update([{target: 'notice', text}]);};
      const saved = await this.settings(context.client);
      if (context.options.revision !== await revision(saved)) {await notice('Settings changed. Reopen /music before saving.'); return;}
      let channel;
      try {this.channels.invalidate(context.client); channel = await this.channels.resolve(context.client, context.options);}
      catch (error) {await notice((error as Error).message); return;}
      if (typeof context.options.enabled !== 'boolean' || typeof channel !== 'string' || !(channel === '' || validId(channel))) {await notice('Choose valid music settings.'); return;}
      if (channel && !(await this.channels.load(context.client)).some(c => c.id === channel)) {await notice('Choose an available channel.'); return;}
      if (context.options.enabled && !channel) {await notice('Choose a default music player channel.'); return;}
      // Stop transmission before acknowledging a disabled module.
      if (!context.options.enabled && (!this.active || this.active.community === context.client.communityId)) await this.closePlayer();
      await writeJson(this.file(context.client.communityId), {enabled: context.options.enabled, channelId: channel});
      if (context.options.enabled) await this.ready(context.client);
      await context.update(await this.card(context.client, 'Saved.'));
    });
  }
  @SlashCommand('music join', 'Join the configured music channel’s voice call and share the radio player')
  @RequiresPermissions('joinCalls')
  @Actions('replyPrivate')
  async join(context: CommandContext) {
    await this.locked(async () => {
      const settings = await this.settings(context.client);
      if (!settings.enabled) {await context.replyPrivate('Music is disabled. An administrator can enable it with /music.'); return;}
      if (!settings.channelId) {await context.replyPrivate('An administrator must configure a music channel with /music first.'); return;}
      if (this.active && !this.active.call.closed) {await context.replyPrivate(this.active.community === context.client.communityId && this.active.channel === settings.channelId ? 'Music is already playing in the configured music channel.' : 'Music is already in another voice call. Use /music leave there first.'); return;}
      try {
        const call = await (await this.ready(context.client)).join(context.client, settings.channelId);
        this.active = {community: context.client.communityId, channel: settings.channelId, call};
        await context.replyPrivate('Started playing radio audio in the configured voice channel.');
      } catch (error) {await context.replyPrivate(`Could not start music: ${(error as Error).message}`);}
    });
  }
  @SlashCommand('music leave', 'Stop music and leave this channel’s voice call')
  @RequiresPermissions('joinCalls')
  @Actions('replyPrivate')
  async leave(context: CommandContext) {
    await this.locked(async () => {
      if (!this.active || this.active.community !== context.client.communityId || this.active.channel !== context.channelId) {await context.replyPrivate('Music is not in this channel’s voice call.'); return;}
      try {await this.stop();}
      catch (error) {
        if (!(error instanceof Error) || !('status' in error) || error.status !== 503) throw error;
        await context.replyPrivate('Music playback stopped, but I could not confirm that the bot left the voice call. Try /music leave again.');
        return;
      }
      await context.replyPrivate('Stopped music and left the voice call.');
    });
  }
  private async stop() {if (this.active) {await this.active.call.close(); this.active = undefined;}}
  async shutdown() {await this.locked(()=>this.closePlayer());}
  async start(client: CommandClient, options: {signal?: AbortSignal; log?: (message: string) => void} = {}) {
    options.signal?.addEventListener('abort', () => {void this.locked(async () => {
      if (!this.active || this.active.community === client.communityId) await this.closePlayer();
    }).catch(error => options.log?.(`Music cleanup: ${error.message}`));}, {once: true});
    await this.locked(async () => {
      if (!options.signal?.aborted && (await this.settings(client)).enabled) {
        await this.ready(client).catch(error => options.log?.(`Music player unavailable: ${error.message}`));
      }
    });
  }
}
