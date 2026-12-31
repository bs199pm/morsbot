import {terminalLog} from '@pulchra/standard-library/logging';
import type {PermissionSpec, Setup} from './config.js';
import type {Snapshot} from './sync.js';

type Row = Record<string, any>;
export function matchingRoles(rows: Row[], name: string): Row[] {
  const kind = name.toLowerCase();
  if (kind === 'everyone' || kind === 'owner') {
    return rows.filter(role => role.kind === kind);
  }
  return rows.filter(role => role.name === name);
}
type Target = {label: string; scope: {kind: 'channel' | 'category'; id: string} | undefined; spec: PermissionSpec};
export const permissionTotal = (setup: Setup) => setup.categories.reduce((count, category) => count
  + (category.permissions?.length ?? 0) + category.channels.reduce((sum, channel) => sum + (channel.settings.permissions?.length ?? 0), 0), 0);

// Overrides use the administration API's raw IDs and revisions, which differ
// from the prefixed messaging IDs and content revisions used for structure.
export class PermissionSync {
  constructor(private setup: Setup, private state: Snapshot, private admin: (body: Row) => Promise<Row>) {}
  private targets(): Target[] {
    const find = (rows: Row[], name: string) => {
      const matches = rows.filter(row => row.name === name);
      if (matches.length > 1) throw new Error(`Multiple permission targets named “${name}”. Rename duplicates before syncing.`);
      return matches[0];
    };
    const targets: Target[] = [];
    for (const category of this.setup.categories) {
      const group = category.name === 'Uncategorized' ? null : find(this.state.groups, category.name);
      for (const spec of category.permissions ?? []) targets.push({label: category.name, spec,
        scope: group ? {kind: 'category', id: group.channel_group_id.slice('channel_group05_'.length)} : undefined});
      for (const channel of category.channels) {
        if (!channel.settings.permissions?.length) continue;
        const row = group === undefined ? undefined : find(this.state.channels.filter(row => row.channel_group_id === (group?.channel_group_id ?? null)), channel.name);
        for (const spec of channel.settings.permissions) targets.push({label: channel.name, spec,
          scope: row ? {kind: 'channel', id: row.channel_id.slice('channel05_'.length)} : undefined});
      }
    }
    return targets;
  }
  private async subjects(targets: Target[]) {
    let roles: Row[] = [];
    if (targets.some(target => target.spec.role !== undefined)) {
      const reply = await this.admin({kind: 'list_roles'});
      if (reply.kind !== 'roles' || !Array.isArray(reply.rows)) throw new Error('Could not read roles for permission overrides.');
      roles = reply.rows;
    }
    return targets.map(target => {
      if (target.spec.memberId) return {kind: 'member', id: target.spec.memberId};
      const matches = matchingRoles(roles, target.spec.role!);
      if (matches.length !== 1) throw new Error(`Permission role “${target.spec.role}” must identify one existing role. Sync roles first or correct its name.`);
      if (matches[0].kind === 'owner') throw new Error('Owner always has community access. Remove the Owner permission override from setup.json.');
      return {kind: 'role', id: matches[0].id, revision: matches[0].revision};
    });
  }
  private async request(target: Target, body: Row): Promise<Row> {
    try {return await this.admin(body);}
    catch (error) {
      if ((error as {status?: number}).status !== 403) throw error;
      throw Object.assign(new Error(`Permission denied during ${body.kind} for ${target.label} (${body.target?.id ?? target.spec.role ?? target.spec.memberId}). Check the target role hierarchy and the bot's access to this scope and its synced channels. If an earlier sync denied everyone View channels, an administrator must restore the bot's View channels override there before retrying.`, {cause: error}),
        {status: 403, permissionSync: true});
    }
  }
  private async read(target: Target, subject: Row) {
    const current = await this.request(target, {kind: 'read_overwrites', scope: target.scope, target: subject, cursor: null, limit: 100});
    if (current.kind !== 'overwrites' || !Array.isArray(current.rows) || current.rows.length > 1 || current.next_cursor
        || current.scope?.id !== target.scope?.id || current.scope?.kind !== target.scope?.kind
        || current.rows.some((row: Row) => row.target?.kind !== subject.kind || row.target?.id !== subject.id)) {
      throw new Error(`Could not read permission overrides for ${target.label}.`);
    }
    return current;
  }
  private async save(target: Target, subject: Row, current: Row, value: Row | null) {
    if (!current.can_manage) throw new Error(`Cannot manage permissions for ${target.label}. Check Manage channel overrides and role hierarchy.`);
    const receipt = await this.request(target, {kind: 'set_overwrite', operation_id: crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''),
      expected_policy_revision: current.policy_revision, scope_kind: target.scope!.kind, scope_id: target.scope!.id, expected_scope_revision: current.scope_revision,
      expected_category_revision: current.synced ? current.category?.revision ?? null : null, target: subject,
      expected_overwrite_revision: current.rows[0]?.revision ?? null, expected_value: current.rows[0]?.value ?? null,
      expected_synced: current.synced, value});
    if (receipt.kind !== 'saved') throw new Error(`Could not confirm permission changes for ${target.label}.`);
  }
  async run(write: boolean, progress?: (changed: boolean, index: number) => void | Promise<void>,
    observe?: (index: number, checks: boolean[]) => void) {
    const targets = this.targets();
    if (write) {
      const missing = targets.find(target => !target.scope);
      if (missing) throw new Error(`Morsbot cannot find or view “${missing.label}”. Check that it exists and that Morsbot has View channels there before syncing permissions.`);
    }
    const subjects = await this.subjects(targets);
    let matched = 0;
    // Finish grants before a configured visibility denial can remove our access.
    // Keep original indexes for assessment/progress, and never add a self-grant.
    const ordered = [...targets.entries()];
    if (write) ordered.sort((a, b) => Number((BigInt(a[1].spec.deny) & 1n) !== 0n) - Number((BigInt(b[1].spec.deny) & 1n) !== 0n));
    for (const [index, target] of ordered) {
      if (!target.scope) {observe?.(index, [false]); continue;}
      const subject = subjects[index];
      const current = await this.read(target, subject);
      const existing = current.rows[0];
      const value = target.spec.allow === '0' && target.spec.deny === '0' ? null : {allow: target.spec.allow, deny: target.spec.deny};
      observe?.(index, value ? [existing?.value?.allow === value.allow, existing?.value?.deny === value.deny] : [!existing]);
      const matches=value ? existing?.value?.allow === value.allow && existing?.value?.deny === value.deny : !existing;
      const needsException=target.scope?.kind==='channel' && current.synced;
      if (matches && !needsException) {
        matched++;
        if (write) await progress?.(false, index);
        continue;
      }
      if (!write) continue;
      await this.save(target, subject, current, value);
      const name = target.spec.role ?? target.spec.memberId;
      terminalLog(`${value ? 'Set' : 'Cleared'} permissions for ${name} on ${target.scope.kind} ${target.label}`, {
        source:'morsbot.community-builder', module:'community-builder', command:'community',
        fields:{event:'community_builder_change',kind:'permissions',target:target.label,subject:name}
      });
      await progress?.(true, index);
    }
    return matched;
  }
}
