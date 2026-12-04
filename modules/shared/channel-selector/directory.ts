import type {CommandClient} from '../../command-context.js';
import {channelPickerScript} from './channel-picker.script.js';

export type Channel = {id: string; name: string};
// The script carries names and submits an index. Bind it to the exact directory
// so renamed, deleted or reordered channels cannot redirect an unsaved choice.
const directoryVersion = async (channels: Channel[]) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(JSON.stringify(channels.map(({id, name}) => [id, name]))))), byte => byte.toString(16).padStart(2, '0')).join('');
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);

export class ChannelDirectory {
  private cache = new Map<string, {expires: number; rows: Promise<Channel[]>}>();
  invalidate(client: Pick<CommandClient, 'communityId'>) {this.cache.delete(client.communityId);}
  async load(client: CommandClient): Promise<Channel[]> {
    const cached = this.cache.get(client.communityId);
    if (cached && cached.expires > Date.now()) return cached.rows;
    const rows = (async () => {
      const channels = new Map<string, Channel>(), seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const result = await client.channel.listCommunity(cursor);
        for (const channel of result.channels) {
          if (!validId(channel.id) || typeof channel.name !== 'string') throw new Error('Invalid channel directory.');
          let name = channel.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() || 'Unnamed channel';
          while (new TextEncoder().encode(name).length > 120) name = [...name].slice(0, -1).join('');
          channels.set(channel.id, {...channel, name});
        }
        cursor = result.nextCursor ?? null;
        if (cursor && seen.has(cursor)) throw new Error('Channel pagination did not advance.');
        if (cursor) seen.add(cursor);
      } while (cursor);
      return [...channels.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', {numeric: true}) || a.id.localeCompare(b.id));
    })();
    this.cache.set(client.communityId, {expires: Date.now() + 30000, rows});
    try {return await rows;} catch (error) {this.invalidate(client); throw error;}
  }

  async data(client: CommandClient, channelId: string | null, resultLimit?: number) {
    const channels = await this.load(client);
    const selected = channels.findIndex(row => row.id === channelId);
    return {script: channelPickerScript(channels.map(row => row.name), '', resultLimit),
      directoryVersion: await directoryVersion(channels), choice: String(selected),
      channelLabel: selected < 0 ? channelId ? 'Unavailable channel' : 'Choose a channel' : `#${channels[selected].name}`};
  }
  async resolve(client: CommandClient, options: Record<string, string | number | boolean>, prefix = '') {
    const choice = options[prefix + 'choice'];
    if (choice === undefined || choice === '' || choice === '-1') return options[prefix + 'channel'] ?? '';
    let channels: Channel[];
    try {channels = await this.load(client);}
    catch {throw new Error('Channels unavailable. Try saving again.');}
    if (!/^\d+$/.test(String(choice)) || !channels[Number(choice)] || options[prefix + 'directory_version'] !== await directoryVersion(channels)) {
      throw new Error('The channel list changed. Reopen settings and select the channel again.');
    }
    return channels[Number(choice)].id;
  }
}
