import {terminalLog} from '@pulchra/standard-library/logging';
import {readJson,writeJson} from '@pulchra/standard-library/storage';
import type {CommandClient} from '../command-context.js';
import {permissionMask, permissionNames} from '@pulchra/standard-library/commands';
import {communityImage} from './community-image.mjs';
import {communityProfile} from './community-profile.mjs';
import {roleIcon} from './role-icon.mjs';
import {communityEmoji, discardRejectedEmoji} from './community-emoji.mjs';
import {communitySoundbite, discardRejectedSoundbite} from './community-soundbite.mjs';
import type {Setup, ChannelSpec} from './config.js';
import {matchingRoles, PermissionSync, permissionTotal} from './permissions.js';
import {ModerationSync} from './moderation.js';

export const sections = ['community', 'rules', 'categories', 'channels', 'roles', 'permissions', 'emojis', 'soundbites', 'moderation'] as const;
export type Section = typeof sections[number];
type Row = Record<string, any>;
export type Snapshot = {groups: Row[]; channels: Row[]};
export type Metric = {matched: number; total: number; blocked: number; percent: number | null; error?: string};
export type Baseline = Record<Section, Metric>;
export const fingerprint = (state: Snapshot) => JSON.stringify([
  state.groups.map(row => [row.channel_group_id, row.revision]).sort(),
  state.channels.map(row => [row.channel_id, row.revision]).sort(),
]);
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
const nonblank = (value: string | undefined) => value?.trim() ? value : undefined;
const changed = (a: Row, b: Row) => Object.keys(b).some(key => a[key] !== b[key]);
const unique = (rows: Row[], name: string, kind: string) => {
  const matches = kind === 'roles' ? matchingRoles(rows, name) : rows.filter(row => row.name === name);
  if (matches.length > 1) throw new Error(`Multiple ${kind} named “${name}”. Rename duplicates before syncing.`);
  return matches[0];
};
function logChange(action: string, kind: string, name: string) {
  terminalLog(`${action} ${kind}${name ? ' ' + name : ''}`, {
    source:'morsbot.community-builder', module:'community-builder', command:'community',
    fields:{event:'community_builder_change',action,kind,name}
  });
}
// The setup lists highest priority first. Only compare slots owned by configured roles.
function misplacedRoles(specs: Setup['roles'], rows: Row[]) {
  const wanted = specs.map(spec => unique(rows, spec.name, 'roles')).filter(role => role?.kind === 'custom');
  const actual = [...wanted].sort((a, b) => b.position - a.position);
  return wanted.filter((role, index) => role.id !== actual[index].id);
}
export class CommunitySync {
  created = 0;
  updated = 0;
  unchanged = 0;
  skipped = 0;
  processed = 0;
  deleted = 0;
  private baseline?: Baseline;
  private matches = new Map<Section, Map<string, number>>();
  onProgress?: (baseline: Baseline, section: Section) => Promise<void>;
  private score(result: Baseline, section: Section, key: string, checks: boolean[]) {
    const fraction = checks.filter(Boolean).length / checks.length;
    const entries = this.matches.get(section) ?? new Map<string, number>();
    result[section].matched += fraction - (entries.get(key) ?? 0);
    entries.set(key, fraction); this.matches.set(section, entries);
  }
  private async confirmed(section: Section, key: string, amount = 1) {
    if (!this.baseline) return;
    const metric = this.baseline[section];
    const entries = this.matches.get(section) ?? new Map<string, number>();
    metric.matched += amount - (entries.get(key) ?? 0);
    entries.set(key, amount); this.matches.set(section, entries);
    if (metric.total && metric.matched >= metric.total - 1e-8) {metric.error = ''; metric.blocked = 0;}
    if (!metric.error && metric.total) metric.percent = Math.floor(metric.matched * 100 / metric.total + 1e-8);
    await this.onProgress?.(this.baseline, section);
  }
  constructor(private client: CommandClient, private setup: Setup, private file: URL, private expiresAt: number,
    private uploads: URL) {}
  summary() {return `${this.created} created · ${this.updated} updated · ${this.unchanged} unchanged · ${this.skipped} skipped`;}
  total(section: Section) {return section === 'community' ? Object.values(this.setup.community ?? {}).filter(value => nonblank(value)).length
    : section === 'soundbites' ? (this.setup.soundbites?.length ?? 0)
    : section === 'rules' ? Number(this.setup.rulesAndTerms !== undefined)
    : section === 'moderation' ? (this.setup.moderation?.reportTypes.length ?? 0) + (this.setup.moderation?.defaultPunishments.length ?? 0)
    : section === 'permissions' ? permissionTotal(this.setup) : section === 'emojis' ? this.setup.emojis.length : section === 'roles' ? this.setup.roles.length : section === 'categories'
    ? this.setup.categories.filter(group => group.name !== 'Uncategorized').length : this.setup.categories.reduce((sum, group) => sum + group.channels.length, 0);}
  async snapshot(): Promise<Snapshot> {
    const [groups, channels] = await Promise.all([this.rows('channel_groups'), this.rows('channels')]);
    return {groups, channels: channels.filter(row => !row.internal)};
  }
  async assess(): Promise<Baseline> {
    this.matches.clear();
    const result = Object.fromEntries(sections.map(section => [section,
      {matched: 0, total: this.total(section as Section), blocked: 0, percent: null, error: ''}])) as Baseline;
    // Directory reads are independent of the profile and rules. Keep their
    // failures separate so a missing channel page cannot hide category results.
    const directory = Promise.allSettled([this.rows('channel_groups'), this.rows('channels')]);
    const assessAssets = async (section: 'emojis' | 'soundbites') => {
      const entries = this.setup[section];
      if (!entries?.length) return;
      try {
        const names = await (section === 'emojis' ? this.emojiNames() : this.soundbiteNames());
        for (const spec of entries) this.score(result, section, spec.name, [names.has(spec.name)]);
      } catch (error) {result[section].error = (error as Error).message;}
    };
    const emojiCheck = assessAssets('emojis'), soundbiteCheck = assessAssets('soundbites');
    if (result.community.total) try {
      const profile = await this.profile(false);
      result.community.matched = profile.matched;
      this.matches.set('community', new Map([['profile', profile.matched]]));
      if (!profile.canEdit && profile.matched < profile.total) {
        result.community.blocked = profile.total - profile.matched;
        result.community.error = 'Grant the bot Manage community profile permission to sync these settings.';
      }
    } catch (error) {result.community.error = (error as Error).message; result.community.blocked = result.community.total;}
    if (result.rules.total) try {
      const rules = await this.readRules();
      result.rules.matched = Number(rules.markdown === this.setup.rulesAndTerms);
      this.matches.set('rules', new Map([['rules', result.rules.matched]]));
      if (!result.rules.matched && !rules.can_manage) {
        result.rules.blocked = 1;
        result.rules.error = 'Grant the bot Manage discoverability permission to sync Rules & Terms.';
      } else if (!result.rules.matched && rules.enabled && !this.setup.rulesAndTerms!.trim()) {
        result.rules.blocked = 1;
        result.rules.error = 'Rules & Terms cannot be blank while required acceptance is enabled.';
      }
    } catch (error) {result.rules.error = (error as Error).message; result.rules.blocked = 1;}
    let state: Snapshot | undefined;
    const [categories, channels] = await directory;
    if (categories.status === 'rejected') {
      result.categories.error = result.channels.error = `Could not load categories: ${categories.reason?.message ?? categories.reason}`;
    } else {
      const groups = categories.value;
      try {
        let position = 0;
        for (const spec of this.setup.categories) {
          if (spec.name === 'Uncategorized') continue;
          const group = unique(groups, spec.name, 'categories');
          this.score(result, 'categories', spec.name, [!!group, group?.position === String(position)]);
          position++;
        }
      } catch (error) {result.categories.error = (error as Error).message;}
      if (channels.status === 'fulfilled') state = {groups, channels: channels.value.filter(row => !row.internal)};
      else result.channels.error = `Could not load channels: ${channels.reason?.message ?? channels.reason}`;
    }
    const assessChannels = async (state: Snapshot) => {
      try {
        const settings = await this.readSettings(state.channels);
        const anonymousNames = new Set(this.setup.categories.flatMap(group => group.channels.filter(channel => channel.settings.anon).map(channel => channel.name)));
        const anonymous = await this.readAnonymousSettings(state.channels.filter(row => anonymousNames.has(row.name)));
        const retention = new Map<string, number | null>();
        const configured = this.setup.categories.flatMap(group => group.channels)
          .filter(channel => channel.settings.retentionDays !== undefined)
          .map(channel => unique(state.channels, channel.name, 'channels'))
          .filter(row => row && row.retention_days === undefined);
        // Missing means unverified. Null is a verified disabled policy.
        for (let i = 0; i < configured.length; i += 4) {
          await Promise.all(configured.slice(i, i + 4).map(async row => {
            retention.set(row.channel_id, (await this.client.channel.retention(row.channel_id)).days);
          }));
        }
        for (const spec of this.setup.categories) {
          const group = spec.name === 'Uncategorized' ? null : unique(state.groups, spec.name, 'categories');
          for (const [position, channel] of spec.channels.entries()) {
            const image = nonblank(channel.settings.imageURL);
            const row = unique(state.channels, channel.name, 'channels');
            const current = row && settings.get(row.channel_id);
            const checks = [!!row, !!row && group !== undefined && row.channel_group_id === (group?.channel_group_id ?? null),
              !!row && row.position === String(position)];
            for (const [key, actual] of [['description', row?.description], ['mentionColor', current?.mention_color],
              ['nsfw', row?.nsfw], ['nsfwMessage', current?.nsfw_message], ['vc', current?.calling_enabled],
              ['historyDays', current?.history_days], ['captureProtection', current?.capture_protection], ['slowmodeSeconds', current?.slowmode_seconds]] as const) {
              const expected = channel.settings[key];
              if (typeof expected === 'string' ? !!nonblank(expected) : expected !== undefined) {
                checks.push(!!row && (key === 'mentionColor' ? String(expected).toLowerCase() : expected) === actual);
              }
            }
            if (channel.settings.retentionDays !== undefined) {
              checks.push(!!row && (row.retention_days === undefined ? retention.get(row.channel_id) : row.retention_days) === channel.settings.retentionDays);
            }
            if (channel.settings.anon) checks.push(!!row && !!anonymous.get(row.channel_id));
            if (image) {
              try {
                const upload = row && await communityImage(image, this.file, this.client.communityId, row.channel_id);
                checks.push(!!upload && await this.iconMatches(current?.icon,upload.operationId));
              } catch {result.channels.blocked++; checks.push(false);}
            }
            this.score(result, 'channels', channel.name, checks);
          }
        }
      } catch (error) {result.channels.error = (error as Error).message;}
    };
    const channelCheck = state && assessChannels(state);
    if (this.setup.roles.length) try {
      const reply = await this.call(this.client.permission.admin, {kind: 'list_roles'});
      if (reply.kind !== 'roles' || !Array.isArray(reply.rows)) throw new Error('Roles unavailable');
      const misplaced = new Set(misplacedRoles(this.setup.roles, reply.rows).map(role => role.id));
      for (const spec of this.setup.roles) {
        const role = unique(reply.rows, spec.name, 'roles');
        if (role && role.kind !== 'custom') {result.roles.blocked++; continue;}
        const icon = await roleIcon(spec.imageURL, this.file, this.client.asset);
        const checks = [!!role && !misplaced.has(role.id)];
        for (const [expected, actual] of [[nonblank(spec.description), role?.description], [icon, role?.icon_image],
          [nonblank(spec.color)?.toLowerCase(), role?.color], [nonblank(spec.permissions), role?.permissions],
          [spec.mentionable, role?.mentionable], [spec.displaySeparately, role?.display_separately]]) {
          if (expected !== undefined) checks.push(!!role && expected === actual);
        }
        this.score(result, 'roles', spec.name, checks);
      }
    } catch (error) {result.roles.error = (error as Error).message;}
    if (result.permissions.total) try {
      if (!state) throw new Error(result.channels.error);
      await new PermissionSync(this.setup, state, value => this.call(this.client.permission.admin, value)).run(false, undefined,
        (index, checks) => this.score(result, 'permissions', String(index), checks));
    } catch (error) {result.permissions.error = (error as Error).message;}
    if (result.moderation.total) try {
      if (!state) throw new Error(result.channels.error);
      const assessed = await this.moderation(state).run(false, undefined,
        (key, checks) => this.score(result, 'moderation', key, checks));
      Object.assign(result.moderation, {blocked: assessed.blocked, error: assessed.error});
    } catch (error) {result.moderation.error = (error as Error).message; result.moderation.blocked = result.moderation.total;}
    await Promise.all([channelCheck, emojiCheck, soundbiteCheck]);
    for (const metric of Object.values(result)) if (!metric.error && metric.total) metric.percent = Math.floor(metric.matched * 100 / metric.total + 1e-8);
    this.baseline = result;
    return result;
  }
  private async call(operation: (value: any, options?: {timeout: number}) => Promise<unknown>, value: Row, timeout?: number): Promise<Row> {
    if (Date.now() > this.expiresAt - 20000) throw new Error('Time limit reached. Click Sync again to continue from the current state.');
    const remaining = this.expiresAt - Date.now() - 20000;
    if (remaining <= 0) throw new Error('Time limit reached. Click Sync again to continue from the current state.');
    const result = await operation(value,
      timeout === undefined ? undefined : {timeout: Math.min(timeout, remaining)}) as Row;
    if (!result || result.kind === 'error' || result.error) throw new Error(`Pulchra rejected the operation (${result?.code ?? 'invalid response'}).`);
    return result;
  }
  private async rows(kind: 'channels' | 'channel_groups'): Promise<Row[]> {
    const rows: Row[] = [], seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const result = await this.call(this.client.community.query, {kind, args: {page: {cursor, limit: 100}}});
      if (result.kind !== kind || !Array.isArray(result.args?.value?.rows)) throw new Error(`Could not read ${kind}.`);
      rows.push(...result.args.value.rows);
      cursor = result.args.value.next_cursor ?? null;
      if (cursor && seen.has(cursor)) throw new Error('Directory pagination did not advance.');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  private async command(kind: string, args: Row) {
    const operation_id = `op05_${id()}`;
    const outcome = await this.call(this.client.community.command, {kind, args: {operation_id, ...args}});
    if (outcome.kind !== 'committed' || outcome.args?.receipt?.operation_id !== operation_id) throw new Error('The community write could not be confirmed. Read the current state before retrying.');
    return outcome.args.receipt;
  }
  private async stableId(kind: string, name: string) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(['morsbot-community-v1', this.client.communityId, kind, name])));
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  }
  async runAll() {
    for (const section of ['community','rules','roles','categories','channels','permissions','emojis','soundbites','moderation'] as const) await this.run(section,section==='channels');
  }
  private async readRules() {
    const current = await this.call(this.client.permission.admin, {kind: 'read_rules'});
    if (current.kind !== 'rules' || typeof current.markdown !== 'string' || typeof current.enabled !== 'boolean'
        || typeof current.can_manage !== 'boolean' || typeof current.policy_revision !== 'string'
        || !/^(0|[1-9][0-9]*)$/.test(current.policy_revision)) {
      throw new Error('Could not read Rules & Terms. Check that the bot host is version 0.1.129 or newer.');
    }
    return current;
  }
  private moderation(state: Snapshot) {
    return new ModerationSync(this.setup.moderation!, state, this.client.communityId, this.uploads, value => this.call(this.client.member.moderation, value));
  }
  private profile(write: boolean) {
    return communityProfile(this.setup.community ?? {},this.file,this.client.communityId,this.uploads,
      value=>this.call(this.client.community.branding,value, 90000),write);
  }
  async run(section: Section, applyCategoryRules=false) {
    if (section === 'rules') {
      const markdown = this.setup.rulesAndTerms;
      if (markdown === undefined) return;
      const current = await this.readRules();
      if (current.markdown === markdown) {this.unchanged++; this.processed++; await this.confirmed('rules', 'rules'); return;}
      if (!current.can_manage) throw new Error('Grant the bot Manage discoverability permission to sync Rules & Terms.');
      if (current.enabled && !markdown.trim()) throw new Error('Rules & Terms cannot be blank while required acceptance is enabled.');
      const operation_id = id();
      const receipt = await this.call(this.client.permission.admin, {kind: 'publish_rules', operation_id,
        expected_policy_revision: current.policy_revision, enabled: current.enabled, markdown});
      if (receipt.kind !== 'saved' || receipt.operation_id !== operation_id) {
        throw new Error('Rules & Terms publication could not be confirmed. Read the current state before retrying.');
      }
      logChange('Published', 'Rules & Terms', '');
      this.updated++; this.processed++;
      await this.confirmed('rules', 'rules');
      return;
    }
    if (section === 'moderation') {
      if (!this.total('moderation')) return;
      await this.moderation(await this.snapshot()).run(true, async (change, key) => {
        if (change !== 'unchanged') logChange(change === 'created' ? 'Created' : 'Updated', 'moderation setting', key);
        this[change]++; this.processed++; await this.confirmed('moderation', key);
      });
      return;
    }
    if (section === 'community') {
      if (!this.total('community')) return;
      const profile = await this.profile(true);
      this.updated += profile.updated;
      this.unchanged += profile.matched;
      this.processed += profile.total;
      await this.confirmed('community', 'profile', profile.total);
      return;
    }
    if (section === 'permissions') {
      if (!this.total('permissions')) return;
      await new PermissionSync(this.setup, await this.snapshot(), value => this.call(this.client.permission.admin, value)).run(true, async (changed, index) => {
        if (changed) this.updated++; else this.unchanged++;
        this.processed++;
        await this.confirmed('permissions', String(index));
      });
      return;
    }
    if (section === 'emojis') return this.emojis();
    if (section === 'soundbites') return this.soundbites();
    if (section === 'roles') return this.roles();
    if (section === 'channels') return this.channels(applyCategoryRules);
    if (section === 'categories') {
      const groups = await this.rows('channel_groups');
      let position = 0;
      for (const spec of this.setup.categories) {
        if (spec.name === 'Uncategorized') continue;
        const group = unique(groups, spec.name, 'categories');
        if (!group) {
          // Deleted native entities retain tombstones. Rebuilds need new entity IDs.
          const channel_group_id = `channel_group05_${id().slice(0,32).padStart(64,'0')}`;
          await this.command('create_channel_group', {channel_group_id, name: spec.name, description: '',position});
          logChange('Created','category',spec.name);
          this.created++;
        } else if (group.position !== String(position)) {
          await this.command('set_channel_group_position', {channel_group_id: group.channel_group_id,
            expected_revision: group.revision, position: String(position)});
          logChange('Reordered','category',spec.name);
          this.updated++;
        } else this.unchanged++;
        position++;
        this.processed++;
        await this.confirmed('categories', spec.name);
      }
      return;
    }
  }
  private async channels(applyCategoryRules:boolean) {
    const categoryRules={...this.setup,categories:this.setup.categories.filter(group=>group.permissions?.length).map(group=>({...group,channels:[]}))};
    if(applyCategoryRules && categoryRules.categories.length){
      const permissions=new PermissionSync(categoryRules,await this.snapshot(),value=>this.call(this.client.permission.admin,value));
      await permissions.run(true);
    }
    const groups = await this.rows('channel_groups');
    // A channel sync never creates categories implicitly.
    for (const spec of this.setup.categories) if (spec.name !== 'Uncategorized' && !unique(groups, spec.name, 'categories')) throw new Error('Sync categories first: some category names are missing.');
    const channels = (await this.rows('channels')).filter(row => !row.internal);
    const plan = this.setup.categories.flatMap(spec => {
      const groupId = spec.name === 'Uncategorized' ? null : unique(groups, spec.name, 'categories')!.channel_group_id;
      return spec.channels.map((channel, position) => ({channel, position, groupId,
        row: unique(channels.filter(row => row.channel_group_id === groupId), channel.name, 'channels') ?? unique(channels, channel.name, 'channels')}));
    });
    // Read configured existing settings together; each channel's writes and
    // progress still finish before the next channel starts.
    const existing = plan.filter(item => item.row).map(item => item.row);
    const settings = await this.readSettings(existing);
    const anonymous = await this.readAnonymousSettings(plan.filter(item => item.row && item.channel.settings.anon).map(item => item.row));
    for (const {channel, position, groupId, row: observed} of plan) {
      let row = observed;
      const created = !row;
      if (created) {
        if(applyCategoryRules && channel.settings.permissions?.some(rule=>((BigInt(rule.deny)|BigInt(rule.allow))&1n)!==0n))throw Error('Create this access-controlled channel with its intended audience before syncing settings.');
        const channel_id = `channel05_${id()}`;
        const args = {channel_id, channel_group_id: groupId, name: channel.name,
          description: nonblank(channel.settings.description) ?? '', nsfw: channel.settings.nsfw ?? false, minimum_role: 'member'};
        const receipt = await this.command('create_channel', {...args,position});
        this.created++;
        row = {...args, channel_id:receipt.channel_id,revision:receipt.revision, position:String(position)};
        settings.set(row.channel_id, {channel_id:row.channel_id, history_days:null, capture_protection:false, slowmode_seconds:0, icon: null, icon_still: null, calling_enabled: true, nsfw_message: '', mention_color: null});
      }
      const moved = row.channel_group_id !== groupId || row.position !== String(position);
      if (moved) {
        await this.command('set_channel_placement', {channel_id: row.channel_id, expected_revision: row.revision, channel_group_id: groupId, position: String(position)});
        Object.assign(row, {revision: String(BigInt(row.revision) + 1n), channel_group_id: groupId, position: String(position)});
      }
      const enable = channel.settings.anon && !anonymous.get(row.channel_id);
      if (enable) {
        const receipt = await this.call(this.client.channel.anonymousChannels, {kind: 'enable', channel_id: row.channel_id});
        if (receipt.saved !== true) throw new Error('Anonymous channel activation was not confirmed.');
        row.revision = receipt.revision;
      }
      const settingsEdited = await this.channelSettings(row, channel.settings, settings.get(row.channel_id));
      let retentionEdited = false;
      if (channel.settings.retentionDays !== undefined && row.retention_days !== channel.settings.retentionDays) {
        const policy = await this.client.channel.retention(row.channel_id);
        if (policy.days !== channel.settings.retentionDays) {
          if (!policy.canManage) throw new Error(`Manage channel retention permission is required for ${channel.name}.`);
          await this.client.channel.setRetention(row.channel_id, Number(policy.scopeRevision), channel.settings.retentionDays);
          retentionEdited = true;
        }
      }
      if (!created) {
        if (moved || enable || settingsEdited || retentionEdited) this.updated++; else this.unchanged++;
      }
      this.processed++;
      if (created || moved || enable || settingsEdited || retentionEdited) logChange(created ? 'Created' : 'Updated','channel',channel.name);
      await this.confirmed('channels', channel.name);
    }
  }
  private async runJobs(jobs: (() => Promise<void>)[]) {
    for (const job of jobs) await job();
  }
  private async soundbiteNames(): Promise<Set<string>> {
    const names = new Set<string>(), seen = new Set<string>();
    let after = '';
    do {
      const result = await this.call(this.client.asset.get, {kind: 'soundbites', after});
      if (!Array.isArray(result.rows) || !(result.next === null || typeof result.next === 'string')
          || result.rows.some((row: Row) => typeof row?.name !== 'string' || !/^sb_[a-f0-9]{28}$/.test(row?.id))) throw new Error('Could not read the soundbite directory.');
      for (const row of result.rows) names.add(row.name);
      after = result.next ?? '';
      if (after && seen.has(after)) throw new Error('Soundbite directory pagination did not advance.');
      if (after) seen.add(after);
    } while (after);
    return names;
  }
  private async soundbites() {
    if (!this.setup.soundbites?.length) return;
    const names = await this.soundbiteNames();
    for (const spec of this.setup.soundbites) {
      if (names.has(spec.name)) {this.unchanged++; this.processed++; await this.confirmed('soundbites', spec.name); continue;}
      try {
        const request = await communitySoundbite(spec, this.file, this.client.communityId, this.client.authorId, this.uploads);
        const receipt = await this.call(this.client.asset.communitySoundbites, request, 90000);
        if (!/^sb_[a-f0-9]{28}$/.test(receipt.id)) throw new Error('Upload not confirmed. Sync soundbites again to retry the saved request.');
        names.add(spec.name);
        this.created++; this.processed++;
        logChange('Added','soundbite',spec.name);
        await this.confirmed('soundbites', spec.name);
      } catch (error) {
        const problem = error as Error & {status?: number; uncertain?: boolean};
        if (problem.status === 400 || problem.status === 413) await discardRejectedSoundbite(spec, this.client.communityId, this.client.authorId, this.uploads);
        const reason = problem.status === 403 ? 'Permission denied. Check bot community access and membership.'
          : problem.status === 404 || problem.status === 405 ? 'Update the bot host to support community soundbites.'
          : problem.uncertain || problem.status === 503 || problem.status === 429 ? 'Upload not confirmed. Sync soundbites again to retry the saved request.'
          : problem.message;
        throw new Error(`Soundbite ${spec.name}: ${reason}`, {cause: error});
      }
    }
  }
  private async emojiNames(): Promise<Set<string>> {
    const names = new Set<string>(), seen = new Set<string>();
    let after = '';
    do {
      const result = await this.call(this.client.asset.get, {kind: 'emojis', after});
      if (!Array.isArray(result.rows) || !(result.next === null || typeof result.next === 'string')
          || result.rows.some((row: Row) => typeof row?.name !== 'string' || !/^ce_[a-f0-9]{28}$/.test(row?.id))) throw new Error('Could not read the emoji directory.');
      for (const row of result.rows) names.add(row.name);
      after = result.next ?? '';
      if (after && seen.has(after)) throw new Error('Emoji directory pagination did not advance.');
      if (after) seen.add(after);
    } while (after);
    return names;
  }
  private async emojis() {await this.runJobs(await this.emojiJobs());}
  private async emojiJobs(): Promise<(() => Promise<void>)[]> {
    if (!this.setup.emojis.length) return [];
    const names = await this.emojiNames();
    return this.setup.emojis.map(spec => async () => {
      if (names.has(spec.name)) {this.unchanged++; this.processed++; await this.confirmed('emojis', spec.name); return;}
      try {
        const request = await communityEmoji(spec, this.file, this.client.communityId, this.client.authorId, this.uploads);
        const receipt = await this.call(this.client.asset.communityEmojis, request, 720000);
        if (!/^ce_[a-f0-9]{28}$/.test(receipt.id)) throw new Error('Upload receipt could not be confirmed. Click Sync emojis again to resume safely.');
        names.add(spec.name);
        this.created++; this.processed++;
        await this.confirmed('emojis', spec.name);
      } catch (error) {
        const problem = error as Error & {status?: number; uncertain?: boolean};
        if (problem.status === 400 || problem.status === 413) await discardRejectedEmoji(spec, this.client.communityId, this.client.authorId, this.uploads);
        const reason = problem.status === 403 ? 'Permission denied. Check the bot installation, community access and membership.'
          : problem.status === 409 ? 'Native upload conflict. Retry this saved request after the community has recovered.'
          : problem.status === 404 || problem.status === 405 ? 'Emoji uploads require bot host 0.1.113-r3 or later.'
          : problem.uncertain || problem.status === 503 || problem.status === 429 ? 'Upload not confirmed. Click Sync emojis again to resume the saved request safely.' : problem.message;
        throw new Error(`Emoji ${spec.name}: ${reason}`, {cause: error});
      }
    });
  }
  private async readAnonymousSettings(channels: Row[]): Promise<Map<string, boolean>> {
    const enabled = new Map<string, boolean>();
    for (let start = 0; start < channels.length; start += 50) {
      const channel_ids = channels.slice(start, start + 50).map(row => row.channel_id);
      const reply = await this.call(this.client.channel.anonymousChannels, {kind: 'read', channel_ids});
      if (!Array.isArray(reply.rows) || reply.rows.some((row: Row) => typeof row.enabled !== 'boolean')) throw new Error('Anonymous channel settings unavailable');
      for (const row of reply.rows) enabled.set(row.channel_id, row.enabled);
      if (channel_ids.some(id => !enabled.has(id))) throw new Error('Anonymous channel settings unavailable');
    }
    return enabled;
  }
  private async readSettings(channels: Row[]): Promise<Map<string, Row>> {
    const settings = new Map<string, Row>();
    channels = channels.filter(row => {
      if (!row.settings) return true;
      settings.set(row.channel_id, row.settings);
      return false;
    });
    for (let start = 0; start < channels.length; start += 50) {
      const ids = channels.slice(start, start + 50).map(row => row.channel_id);
      const reply = await this.call(this.client.channel.settings, {kind: 'read', channel_ids: ids});
      if (reply.kind !== 'settings' || !Array.isArray(reply.rows)) throw new Error('Channel settings unavailable');
      for (const row of reply.rows) settings.set(row.channel_id, row);
      if (ids.some(id => !settings.has(id))) throw new Error('Channel settings unavailable');
    }
    return settings;
  }
  private iconReceipt(operation: string) {return new URL(`channel-icon-${operation}.json`,this.uploads);}
  private async iconMatches(icon: string | null | undefined,operation: string) {
    if(!icon)return false;
    const receipt=await readJson(this.iconReceipt(operation)) as {fileId:string}|undefined;
    return receipt?.fileId===icon;
  }
  private async channelSettings(row: Row, spec: ChannelSpec, observed?: Row) {
    const current = observed ?? (await this.readSettings([row])).get(row.channel_id)!;
    const desired = this.desiredSettings(row, current, spec);
    const image = nonblank(spec.imageURL);
    // The host detects the format and normalizes static or animated channel icons.
    if (image) {
      const upload = await communityImage(image, this.file, this.client.communityId, row.channel_id);
      if (!await this.iconMatches(current.icon,upload.operationId)) {
        const uploaded = await this.call(this.client.asset.channelIconImages, {operation_id: upload.operationId, channel_id: row.channel_id.slice('channel05_'.length), content_base64: upload.content,
          settings: {kind: 'save', operation_id: `op05_${id()}`, channel_id: row.channel_id, expected_revision: row.revision, ...desired}}, 90000).catch(error => {
            throw new Error(`Could not upload the icon for "${row.name}" (${image}): ${error instanceof Error ? error.message : String(error)}`, {cause: error});
          });
        if (uploaded.attachment_id !== upload.operationId || (uploaded.still !== null
            && (typeof uploaded.still?.attachment_id !== 'string' || !/^[a-f0-9]{64}$/.test(uploaded.still.attachment_id)
              || /^0+$/.test(uploaded.still.attachment_id)))) throw new Error('Unexpected image upload receipt.');
        if (typeof uploaded.file_id !== 'string' || !/^blob_[a-z2-7]{51}[aq]$/.test(uploaded.file_id))throw Error('Invalid channel icon ID.');
        if (uploaded.settings_saved !== true) throw new Error('The host did not confirm the channel settings update.');
        await writeJson(this.iconReceipt(upload.operationId),{fileId:uploaded.file_id});
        return true;
      }
    }
    if (!changed({...row, ...current}, desired)) return false;
    const saved = await this.call(this.client.channel.settings, {kind: 'save', operation_id: `op05_${id()}`, channel_id: row.channel_id, expected_revision: row.revision, ...desired});
    if (saved.kind !== 'saved') throw new Error(`Could not save settings for ${row.name}.`);
    return true;
  }
  private desiredSettings(row: Row, current: Row, spec: ChannelSpec): Row {
    return {name: row.name, description: nonblank(spec.description) ?? row.description, nsfw: spec.nsfw ?? row.nsfw,
      minimum_role: row.minimum_role, icon: current.icon, icon_still: current.icon_still, mention_color: nonblank(spec.mentionColor)?.toLowerCase() ?? current.mention_color,
      ...(spec.historyDays === undefined ? {} : {history_days: spec.historyDays}),
      ...(spec.captureProtection === undefined ? {} : {capture_protection: spec.captureProtection}),
      ...(spec.slowmodeSeconds === undefined ? {} : {slowmode_seconds: spec.slowmodeSeconds}),
      calling_enabled: spec.vc ?? current.calling_enabled, nsfw_message: nonblank(spec.nsfwMessage) ?? current.nsfw_message};
  }
  private async roles() {
    if (!this.setup.roles.length) return;
    // Check the complete plan before creating roles, using the host's current
    // grant ceiling (which can exclude features even an administrator cannot grant).
    const authority = await this.call(this.client.permission.admin, {kind: 'list_roles'});
    if (authority.kind !== 'roles' || !Array.isArray(authority.rows)) throw new Error('Could not read roles.');
    if (!authority.can_manage) throw new Error('Grant the bot Manage roles and place it above the roles to sync.');
    for (const spec of this.setup.roles) {
      const existing = unique(authority.rows, spec.name, 'roles');
      const permissions = BigInt(nonblank(spec.permissions) ?? existing?.permissions ?? '0');
      if (!permissions) continue;
      if (typeof authority.delegable_permissions !== 'string') throw new Error('Could not read the bot\'s role permission grant ceiling.');
      const denied = permissions & ~BigInt(authority.delegable_permissions);
      if (denied) {
        const names = permissionNames.filter(name => (denied & BigInt(permissionMask([name]))) !== 0n);
        throw new Error(`Cannot sync role “${spec.name}”: the host does not allow this bot to grant ${names.join(', ') || denied.toString()}. Update setup.json or the bot's grants; unavailable host features cannot be granted.`);
      }
    }
    const unchanged = new Set<string>();
    for (const spec of [...this.setup.roles].reverse()) {
      const icon = await roleIcon(spec.imageURL, this.file, this.client.asset);
      const result = await this.call(this.client.permission.admin, {kind: 'list_roles'});
      if (result.kind !== 'roles' || !Array.isArray(result.rows)) throw new Error('Could not read roles.');
      if (!result.can_manage) throw new Error('Grant the bot Manage roles and place it above the roles to sync.');
      const existing = unique(result.rows, spec.name, 'roles');
      if (existing && existing.kind !== 'custom') throw new Error(`“${spec.name}” is a protected role. Only custom roles can be synced.`);
      const role = {...existing, id: existing?.id ?? await this.stableId('role', spec.name), kind: 'custom', name: spec.name,
        ...(icon === undefined ? {} : {icon_image: icon}),
        description: nonblank(spec.description) ?? existing?.description ?? '', color: nonblank(spec.color)?.toLowerCase() ?? existing?.color ?? null,
        // The adapter chooses an available position below the bot's current role.
        position: existing?.position ?? 0, permissions: nonblank(spec.permissions) ?? existing?.permissions ?? '0',
        mentionable: spec.mentionable ?? existing?.mentionable ?? false,
        display_separately: spec.displaySeparately ?? existing?.display_separately ?? false, revision: existing?.revision ?? '1'};
      if (existing && existing.position >= result.highest_position) throw new Error(`Cannot sync role ${spec.name}: it is at or above the bot's highest role.`);
      if (existing && !changed(existing, role)) {unchanged.add(existing.id); this.unchanged++; this.processed++; continue;}
      if (existing) role.revision = String(BigInt(existing.revision) + 1n);
      const saved = await this.call(this.client.permission.admin, {kind: existing ? 'update_role' : 'create_role', operation_id: id(),
        expected_policy_revision: result.policy_revision, ...(existing ? {expected_role_revision: existing.revision} : {}), role});
      if (saved.kind !== 'saved') throw new Error(`Could not save role ${spec.name}.`);
      if (existing) this.updated++; else this.created++;
      this.processed++;
      logChange(existing ? 'Updated' : 'Created','role',spec.name);
    }
    let catalog = await this.call(this.client.permission.admin, {kind:'list_roles'});
    if (catalog.kind !== 'roles' || !Array.isArray(catalog.rows)) throw new Error('Could not verify role priority.');
    const reordered = new Map<string, Row>();
    for (let swaps = 0; swaps < this.setup.roles.length; swaps++) {
      const moved = misplacedRoles(this.setup.roles, catalog.rows);
      if (!moved.length) break;
      // Fix the highest misplaced slot with one small swap. Never send the
      // whole catalog, and bind each swap to freshly read authority/revisions.
      const wanted = moved[0];
      const occupant = moved.reduce((highest, role) => role.position > highest.position ? role : highest);
      const roles = [occupant, wanted].map(role => ({id:role.id, expected_revision:role.revision}));
      const saved = await this.call(this.client.permission.admin, {kind:'reorder_roles', operation_id:id(),
        expected_policy_revision:catalog.policy_revision, roles});
      if (saved.kind !== 'saved') throw new Error('Could not save role priority.');
      for (const role of [occupant, wanted]) reordered.set(role.id, role);
      catalog = await this.call(this.client.permission.admin, {kind:'list_roles'});
      if (catalog.kind !== 'roles' || !Array.isArray(catalog.rows)) throw new Error('Could not verify role priority.');
    }
    if (misplacedRoles(this.setup.roles, catalog.rows).length) throw new Error('Role priority changed during sync. Run Sync roles again.');
    for (const role of reordered.values()) {
      if (unchanged.has(role.id)) {this.unchanged--; this.updated++;}
      logChange('Reordered','role',role.name);
    }
    for (const spec of this.setup.roles) await this.confirmed('roles', spec.name);
  }
  async reset(plan: Snapshot, keeperId: string) {
    const current = await this.snapshot();
    if (fingerprint(current) !== fingerprint(plan)) throw new Error('Community changed since the reset preview. Review reset again.');
    const keeper = current.channels.find(row => row.channel_id === keeperId);
    if (!keeper) throw new Error('Open /community in the channel you want to keep as general.');
    // Keep the source channel alive so its private confirmation can still be delivered.
    if (keeper.channel_group_id !== null || keeper.position !== '0') {
      await this.command('set_channel_placement', {channel_id: keeperId, expected_revision: keeper.revision, channel_group_id: null, position: '0'});
      keeper.revision = String(BigInt(keeper.revision) + 1n);
    }
    const settings = await this.call(this.client.channel.settings, {kind: 'read', channel_ids: [keeperId]});
    const currentSettings = settings.rows?.find((row: Row) => row.channel_id === keeperId);
    if (settings.kind !== 'settings' || !currentSettings) throw new Error('Could not read the general channel settings. Reset stopped.');
    const desired = {name: 'general', description: '', nsfw: false, minimum_role: 'member',
      icon: null, icon_still: null, mention_color: null, calling_enabled: true, nsfw_message: ''};
    if (changed({...keeper, ...currentSettings}, desired)) {
      const saved = await this.call(this.client.channel.settings, {kind: 'save', operation_id: `op05_${id()}`, channel_id: keeperId,
        expected_revision: keeper.revision, ...desired});
      if (saved.kind !== 'saved') throw new Error('Could not prepare the general channel. Reset stopped.');
    }
    this.processed++;
    for (const channel of current.channels) {
      if (channel.channel_id === keeperId) continue;
      await this.command('delete_channel', {channel_id: channel.channel_id, expected_revision: channel.revision});
      logChange('Deleted','channel',channel.name);
      this.deleted++; this.processed++;
    }
    let groupRevision: string | undefined;
    const retainedGroups = new Set<string>();
    for (const group of current.groups) {
      try {
        const receipt = await this.command('delete_channel_group', {channel_group_id: group.channel_group_id, expected_revision: groupRevision ?? group.revision, delete_child_channels: false});
        groupRevision = receipt.revision;
      } catch (error) {
        if ((error as {status?: number}).status === 403) {
          retainedGroups.add(group.channel_group_id);
          continue;
        }
        throw error;
      }
      logChange('Deleted','category',group.name);
      this.deleted++; this.processed++;
    }
    const final = await this.snapshot();
    if (final.groups.length !== retainedGroups.size || final.groups.some(group => !retainedGroups.has(group.channel_group_id)) ||
        final.channels.length !== 1 || final.channels[0].channel_id !== keeperId || final.channels[0].channel_group_id !== null || final.channels[0].name !== 'general') {
      throw new Error('Reset could not be verified. Review the current state before continuing.');
    }
    return retainedGroups.size;
  }
}
