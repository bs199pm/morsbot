import {permissionMask} from '@pulchra/standard-library/commands';
import {readJson, writeJson} from '@pulchra/standard-library/storage';
import type {ModerationSpec} from './config.js';
import type {Snapshot} from './sync.js';

type Row = Record<string, any>;
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
const unique = (rows: Row[], name: string) => {
  const matches = rows.filter(row => row.name === name);
  if (matches.length > 1) throw new Error(`Multiple moderation definitions named "${name}". Rename duplicates before syncing.`);
  return matches[0];
};
// Native objects may arrive with a different property/target order.
const canonical = (value: any): string => JSON.stringify(value, (_key, next) =>
  next && typeof next === 'object' && !Array.isArray(next)
    ? Object.fromEntries(Object.keys(next).sort().map(key => [key, next[key]])) : next);
const content = (row: Row) => ({name: row.name, description: row.description, enabled: row.enabled,
  details: row.details.kind === 'offence' ? {...row.details, targets: [...row.details.targets].sort()} : row.details});

export class ModerationSync {
  private revision: string | undefined;
  private policy: string | undefined;
  private pending: URL;
  constructor(private spec: ModerationSpec, private state: Snapshot, communityId: string, storage: URL,
    private call: (operation: Row) => Promise<Row>) {
    this.pending = new URL(`moderation-${communityId}.json`, storage);
  }
  private async request(op: Row) {
    try {return await this.call(op);} catch (error) {
      const status = (error as {status?: number}).status;
      if (status === 404) throw new Error('Update the Pulchra bot host and desktop to use moderation definition sync.');
      if (status === 403) throw new Error('Grant the bot Manage offences and Manage punishment defaults, plus access to any preset channel.');
      throw error;
    }
  }
  private async commit(op: Row) {
    let result: Row;
    try {result = await this.call(op);} catch (error) {
      // These statuses reject the request before committing. Uncertain saves keep
      // their exact request so a later click can recover its durable receipt.
      if ([400, 409, 413, 429].includes((error as {status?: number}).status ?? 0)) await writeJson(this.pending, null);
      if ((error as {status?: number}).status === 403) throw new Error('Grant the bot Manage offences and Manage punishment defaults, plus access to any preset channel.');
      throw error;
    }
    if (result.kind !== 'saved' || result.operation_id !== op.operation_id || result.version !== op.value.version
      || !/^\d+$/.test(result.catalog_revision)) throw new Error('Moderation save could not be confirmed. Click Sync again to recover the result.');
    await writeJson(this.pending, null);
    this.revision = result.catalog_revision;
    if (result.policy_revision) this.policy = result.policy_revision;
  }
  private async list(kind: string) {
    const rows: Row[] = [], seen = new Set<string>(); let cursor: string | null = null;
    do {
      const result = await this.request({kind: 'list', definition_kind: kind, enabled: null, cursor, limit: 50});
      if (result.kind !== 'page' || result.definition_kind !== kind || !Array.isArray(result.rows)
        || !/^\d+$/.test(result.catalog_revision) || !/^\d+$/.test(result.policy_revision)) throw new Error('Moderation definitions unavailable.');
      if ((this.revision !== undefined && this.revision !== result.catalog_revision)
        || (this.policy !== undefined && this.policy !== result.policy_revision)) throw new Error('Moderation definitions changed. Click Sync again to read the latest state.');
      this.revision = result.catalog_revision;
    if (result.policy_revision) this.policy = result.policy_revision; this.policy = result.policy_revision;
      rows.push(...result.rows); cursor = result.next_cursor ?? null;
      if (cursor && seen.has(cursor)) throw new Error('Moderation pagination did not advance.');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  private action(action: ModerationSpec['defaultPunishments'][number]['action']) {
    const kinds = {warning: 'warning', hideContent: 'hide_content', requestSuspension: 'request_suspension', requestRemoval: 'request_removal', restriction: 'restriction', channelBan: 'channel_ban'};
    const result: Row = {kind: kinds[action.kind]};
    if (action.kind === 'restriction' || action.kind === 'channelBan') {
      let channel = null;
      if (action.channel) {
        const matches = this.state.channels.filter(row => row.name === action.channel);
        if (matches.length !== 1) throw new Error(`Preset channel "${action.channel}" must identify one accessible channel. Sync channels first.`);
        channel = matches[0].channel_id.replace(/^channel05_/, '');
      }
      Object.assign(result, {channel, duration_seconds: action.durationSeconds == null ? null : String(action.durationSeconds)});
      if (action.kind === 'restriction') result.denied = permissionMask(action.deniedPermissions);
    }
    return result;
  }
  async run(write: boolean, progress: (change: 'created' | 'updated' | 'unchanged', key: string) => void | Promise<void> = () => {},
    observe?: (key: string, checks: boolean[]) => void) {
    if (write) {
      const pending = await readJson(this.pending) as Row | null | undefined;
      if (pending) await this.commit(pending);
      this.revision = undefined;
    }
    const defaults = this.spec.defaultPunishments.length ? await this.list('default') : [];
    const reports = this.spec.reportTypes.length ? await this.list('offence') : [];
    let matched = 0, blocked = 0; const errors = new Set<string>();
    const sync = async (spec: Row, rows: Row[], details: (old: Row | undefined) => Row) => {
      try {
        const old = unique(rows, spec.name);
        const desired = {name: spec.name, description: spec.description ?? old?.description ?? '', enabled: spec.enabled ?? old?.enabled ?? false, details: details(old)};
        const key = `${desired.details.kind}:${spec.name}`;
        const wanted = content(desired), current = old && content(old);
        observe?.(key, [!!old, ...Object.keys(wanted).map(field => !!current && canonical(current[field as keyof typeof current]) === canonical(wanted[field as keyof typeof wanted]))]);
        if (old && canonical(content(old)) === canonical(content(desired))) {matched++; if (write) await progress('unchanged', key); return;}
        if (!write) return;
        const value = {...desired, id: old?.id ?? id(), version: String(BigInt(old?.version ?? '0') + 1n)};
        const op = {kind: 'save', operation_id: id(), expected_catalog_revision: this.revision,
          expected_policy_revision: this.policy, expected_version: old?.version ?? null, value};
        await writeJson(this.pending, op);
        await this.commit(op);
        if (old) rows.splice(rows.indexOf(old), 1);
        rows.push(value); await progress(old ? 'updated' : 'created', key);
      } catch (error) {
        if (write) throw error;
        blocked++; errors.add((error as Error).message);
      }
    };
    for (const spec of this.spec.defaultPunishments) await sync(spec, defaults, old => ({kind: 'default', action: this.action(spec.action),
      public_reason: spec.publicReason ?? old?.details.public_reason ?? '', private_guidance: spec.privateGuidance ?? old?.details.private_guidance ?? ''}));
    for (const spec of this.spec.reportTypes) await sync(spec, reports, old => {
      let reference = spec.defaultPunishment === undefined ? old?.details.default ?? null : null;
      if (spec.defaultPunishment) {
        const preset = unique(defaults, spec.defaultPunishment);
        if (!preset) {
          // Missing presets are ordinary unsynced items during assessment.
          if (!write) return {kind: 'offence', targets: spec.targets, default: {id: '', version: ''}};
          throw new Error(`Sync punishment preset "${spec.defaultPunishment}" first.`);
        }
        if (preset.enabled) reference = {id: preset.id, version: preset.version};
        else if (old && old.details.default?.id === preset.id) reference = old.details.default;
        else throw new Error(`Report type "${spec.name}" cannot link to disabled preset "${spec.defaultPunishment}". Enable that preset or set defaultPunishment to null.`);
      }
      return {kind: 'offence', targets: spec.targets, default: reference};
    });
    return {matched, blocked, error: [...errors].join(' ')};
  }
}
