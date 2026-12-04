import type {CommandClient} from '../../command-context.js';
import {userPickerScript} from './user-picker.script.js';

export type User = {id: string; name: string; isBot?: boolean};
// The script carries names and submits an index. Bind it to the exact directory
// so renamed, deleted or reordered users cannot redirect an unsaved choice.
const directoryVersion = async (users: User[]) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(JSON.stringify(users.map(({id, name}) => [id, name]))))), byte => byte.toString(16).padStart(2, '0')).join('');
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);

export class UserDirectory {
  private cache = new Map<string, {expires: number; rows: Promise<User[]>}>();
  invalidate(client: Pick<CommandClient, 'communityId'>) {this.cache.delete(client.communityId);}
  async load(client: CommandClient): Promise<User[]> {
    const cached = this.cache.get(client.communityId);
    if (cached && cached.expires > Date.now()) return cached.rows;
    const rows = (async () => {
      const users = new Map<string, User>(), seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const result = await client.permission.admin({kind: 'list_members',
          filter: {search: '', role_id: null, state: 'active'}, cursor, limit: 100}) as
          {kind: string; rows: {id: string; display_name: string; state: string; isBot?: boolean}[]; next_cursor: string | null};
        if (result.kind !== 'members' || !Array.isArray(result.rows)) throw new Error('Invalid user directory.');
        for (const user of result.rows) {
          if (!validId(user.id) || typeof user.display_name !== 'string') throw new Error('Invalid user directory.');
          if (user.state !== 'active') continue;
          let name = user.display_name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() || 'Unnamed user';
          while (new TextEncoder().encode(name).length > 120) name = [...name].slice(0, -1).join('');
          users.set(user.id, {id: user.id, name, ...(typeof user.isBot==='boolean' ? {isBot:user.isBot} : {})});
        }
        cursor = result.next_cursor ?? null;
        if (cursor !== null && (typeof cursor !== 'string' || !cursor || seen.has(cursor))) throw new Error('User pagination did not advance.');
        if (cursor) seen.add(cursor);
      } while (cursor);
      return [...users.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', {numeric: true}) || a.id.localeCompare(b.id));
    })();
    this.cache.set(client.communityId, {expires: Date.now() + 30000, rows});
    try {return await rows;} catch (error) {this.invalidate(client); throw error;}
  }

  async data(client: CommandClient, userId: string | null) {
    const users = await this.load(client);
    const selected = users.findIndex(row => row.id === userId);
    return {script: userPickerScript(users.map(row => row.name)),
      directoryVersion: await directoryVersion(users), choice: String(selected),
      userLabel: selected < 0 ? userId ? 'Unavailable user' : 'Choose a user' : `@${users[selected].name}`};
  }
  async resolve(client: CommandClient, options: Record<string, string | number | boolean>) {
    const choice = options.choice;
    if (choice === undefined || choice === '' || choice === '-1') return options.user ?? '';
    let users: User[];
    try {users = await this.load(client);}
    catch {throw new Error('Users unavailable. Try saving again.');}
    if (!/^\d+$/.test(String(choice)) || !users[Number(choice)] || options.directory_version !== await directoryVersion(users)) {
      throw new Error('The user list changed. Reopen settings and select the user again.');
    }
    return users[Number(choice)].id;
  }
}
