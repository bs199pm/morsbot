import type {CommandClient} from '../../command-context.js';
import {rolePickerScript} from './role-picker.script.js';

export type Role = {id: string; name: string};
// The script carries names and submits an index. Bind it to the exact directory
// so renamed, deleted or reordered roles cannot redirect an unsaved choice.
const directoryVersion = async (roles: Role[]) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(JSON.stringify(roles.map(({id, name}) => [id, name]))))), byte => byte.toString(16).padStart(2, '0')).join('');
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);

export class RoleDirectory {
  constructor(private readonly assignableOnly = false) {}
  private cache = new Map<string, {expires: number; rows: Promise<Role[]>}>();
  invalidate(client: Pick<CommandClient, 'communityId'>) {this.cache.delete(client.communityId);}
  async load(client: CommandClient): Promise<Role[]> {
    const cached = this.cache.get(client.communityId);
    if (cached && cached.expires > Date.now()) return cached.rows;
    const rows = (async () => {
      const result = await client.permission.admin({kind: 'list_roles', ...(this.assignableOnly ? {assignableOnly: true} : {})}) as {kind: string; rows: Role[]};
      if (result.kind !== 'roles' || !Array.isArray(result.rows)) throw new Error('Invalid role directory.');
      const roles = new Map<string, Role>();
      for (const role of result.rows) {
          if (/^protected:[15]$/.test(role.id)) continue;
        if (!validId(role.id) || typeof role.name !== 'string') throw new Error('Invalid role directory.');
        let name = role.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() || 'Unnamed role';
        while (new TextEncoder().encode(name).length > 120) name = [...name].slice(0, -1).join('');
        roles.set(role.id, {id: role.id, name});
      }
      return [...roles.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', {numeric: true}) || a.id.localeCompare(b.id));
    })();
    this.cache.set(client.communityId, {expires: Date.now() + 30000, rows});
    try {return await rows;} catch (error) {this.invalidate(client); throw error;}
  }

  async data(client: CommandClient, roleId: string | null) {
    const roles = await this.load(client);
    const selected = roles.findIndex(row => row.id === roleId);
    return {script: rolePickerScript(roles.map(row => row.name)),
      directoryVersion: await directoryVersion(roles), choice: String(selected),
      roleLabel: selected < 0 ? roleId ? 'Unavailable role' : 'Choose a role' : `@${roles[selected].name}`};
  }
  async resolve(client: CommandClient, options: Record<string, string | number | boolean>) {
    const choice = options.choice;
    if (choice === undefined || choice === '' || choice === '-1') return options.role ?? '';
    let roles: Role[];
    try {roles = await this.load(client);}
    catch {throw new Error('Roles unavailable. Try saving again.');}
    if (!/^\d+$/.test(String(choice)) || !roles[Number(choice)] || options.directory_version !== await directoryVersion(roles)) {
      throw new Error('The role list changed. Reopen settings and select the role again.');
    }
    return roles[Number(choice)].id;
  }
}
