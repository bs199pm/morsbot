import {permissionMask, type PermissionName} from '@pulchra/standard-library/commands';

export type PermissionSpec = {role?: string; memberId?: string; allow: string; deny: string};
export type ChannelSpec = {historyDays?: number | null; slowmodeSeconds?: number; captureProtection?: boolean; retentionDays?: number | null; imageURL?: string; description?: string; mentionColor?: string; anon?: boolean; nsfw?: boolean; nsfwMessage?: string; vc?: boolean; permissions?: PermissionSpec[]};
export type CommunitySpec = {themeColor?: string; name?: string; description?: string; imageURL?: string; backgroundImageURL?: string};
// Parsed roles carry the native mask; setup.json supplies an array of permission names.
export type RoleSpec = {name: string; imageURL?: string; description?: string; color?: string; permissions?: string; mentionable?: boolean; displaySeparately?: boolean};
export type EmojiSpec = {name: string; imageURL: string};
export type SoundbiteSpec = {name: string; audioURL: string; imageURL?: string};
type PunishmentAction = {kind: 'warning' | 'hideContent' | 'requestSuspension' | 'requestRemoval'}
  | {kind: 'restriction'; deniedPermissions: PermissionName[]; durationSeconds?: number | null; channel?: string | null}
  | {kind: 'channelBan'; channel: string; durationSeconds?: number | null};
export type ModerationSpec = {
  reportTypes: {name: string; description?: string; enabled?: boolean; targets: ('member' | 'post' | 'attachment' | 'channel')[]; defaultPunishment?: string | null}[];
  defaultPunishments: {name: string; description?: string; enabled?: boolean; action: PunishmentAction; publicReason?: string; privateGuidance?: string}[];
};
// rulesAndTerms paragraphs are joined into one textbox value.
export type Setup = {community?: CommunitySpec; rulesAndTerms?: string; moderation?: ModerationSpec; soundbites?: SoundbiteSpec[]; categories: {name: string; permissions?: PermissionSpec[]; channels: {name: string; settings: ChannelSpec}[]}[]; roles: RoleSpec[]; emojis: EmojiSpec[]};
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const bytes = (value: string) => new TextEncoder().encode(value).length;
function text(value: unknown, label: string, maximum: number, required = false): asserts value is string | undefined {
  if ((!required && value === undefined) || (typeof value === 'string' && bytes(value) <= maximum && (!required || !!value.trim()))) return;
  throw new Error(`${label} must be ${required ? 'nonblank ' : ''}text (at most ${maximum} bytes).`);
}
function fields(value: Record<string, unknown>, strings: Record<string, number>, booleans: string[], label: string) {
  for (const key of Object.keys(value)) {
    if (Object.hasOwn(strings, key)) text(value[key], `${label}.${key}`, strings[key]);
    else if (booleans.includes(key)) {if (typeof value[key] !== 'boolean') throw new Error(`${label}.${key} must be true or false.`);}
    else throw new Error(`Unsupported field: ${label}.${key}.`);
  }
}
export function parseSetup(value: unknown): Setup {
  if (!record(value)) throw new Error('setup.json must contain an object.');
  for (const key of Object.keys(value)) if (!['community', 'rulesAndTerms', 'moderation', 'roles', 'categories', 'categores', 'emojis', 'soundbites'].includes(key)) throw new Error(`Unsupported setup section: ${key}.`);
  if (value.rulesAndTerms !== undefined && (!Array.isArray(value.rulesAndTerms)
      || !value.rulesAndTerms.every(paragraph => typeof paragraph === 'string'))) {
    throw new Error('rulesAndTerms must be an array of paragraph strings.');
  }
  const rulesAndTerms = value.rulesAndTerms?.join('\n\n');
  if (rulesAndTerms !== undefined && bytes(rulesAndTerms) > 16384) throw new Error('Rules & Terms must be at most 16,384 UTF-8 bytes, including paragraph breaks.');
  const moderation = parseModeration(value.moderation);
  if (value.community !== undefined) {
    if (!record(value.community)) throw new Error('community must contain profile settings.');
    fields(value.community, {themeColor: 7, name: 512, description: 8192, imageURL: 4096, backgroundImageURL: 4096}, [], 'Community');
    const theme = value.community.themeColor;
    if (typeof theme === 'string' && theme.trim() && !/^#[0-9a-fA-F]{6}$/.test(theme)) {
      throw new Error('Community.themeColor must be a six-digit hex color such as #ea3434.');
    }
    for (const [key, maximum] of [['name',128],['description',2048]] as const) {
      const text = value.community[key];
      if (typeof text === 'string' && (Array.from(text).length > maximum || /[\u0000-\u001f\u007f-\u009f]/.test(text))) {
        throw new Error(`Community ${key} must be at most ${maximum} characters without control characters.`);
      }
    }
  }
  if (value.categories !== undefined && value.categores !== undefined) throw new Error('Use only one categories key.');
  // The user's original file spells this key "categores".
  const categories = value.categories ?? value.categores ?? {};
  if (!record(categories)) throw new Error('categories must map category names to channel objects.');
  const channelNames = new Set<string>();
  const parsed = Object.entries(categories).map(([name, category]) => {
    text(name, 'Category name', 128, true);
    if (!record(category)) throw new Error(`${name} must contain channel objects.`);
    const nested = Object.hasOwn(category, 'channels') || Object.hasOwn(category, 'permissions');
    const permissions = nested ? parsePermissions(category.permissions, name) : undefined;
    if (nested) for (const key of Object.keys(category)) if (!['channels', 'permissions'].includes(key)) throw new Error(`Unsupported category field: ${name}.${key}.`);
    if (name === 'Uncategorized' && permissions?.length) throw new Error('Uncategorized is not a real category. Put its permissions on individual channels.');
    const channels = nested ? category.channels ?? {} : category;
    if (!record(channels)) throw new Error(`${name} must contain channel objects.`);
    return {name, ...(permissions === undefined ? {} : {permissions}), channels: Object.entries(channels).map(([channel, settings]) => {
      text(channel, 'Channel name', 128, true);
      if (channelNames.has(channel)) throw new Error(`Duplicate channel name: ${channel}. Use distinct names so sync can identify channels to move.`);
      channelNames.add(channel);
      if (!record(settings)) throw new Error(`${channel} must contain settings.`);
      const {permissions, retentionDays, historyDays, slowmodeSeconds, ...options} = settings;
      if (retentionDays !== undefined && retentionDays !== null &&
        (typeof retentionDays !== 'number' || !Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 36500)) {
        throw new Error(`${channel}.retentionDays must be null or a whole number from 1 to 36500.`);
      }
      if (historyDays !== undefined && historyDays !== null &&
        (typeof historyDays !== 'number' || !Number.isInteger(historyDays) || historyDays < 0 || historyDays > 36500)) {
        throw new Error(`${channel}.historyDays must be null or a whole number from 0 to 36500.`);
      }
      if (slowmodeSeconds !== undefined && (typeof slowmodeSeconds !== 'number' || ![0,60,300,600,1800,3600,10800,28800,86400].includes(slowmodeSeconds))) {
        throw new Error(`${channel}.slowmodeSeconds must be a supported slowmode interval.`);
      }
      fields(options, {imageURL: 4096, description: 4096, nsfwMessage: 4096, mentionColor: 7}, ['anon', 'nsfw', 'vc', 'captureProtection'], channel);
      if (typeof settings.mentionColor === 'string' && settings.mentionColor.trim() && !/^#[a-f0-9]{6}$/i.test(settings.mentionColor)) throw new Error(`${channel}.mentionColor must be #RRGGBB.`);
      if (typeof settings.nsfwMessage === 'string' && (bytes(settings.nsfwMessage) > 4000 || [...settings.nsfwMessage].length > 1000)) throw new Error(`${channel}.nsfwMessage exceeds 1000 characters or 4000 bytes.`);
      const overrides = parsePermissions(permissions, channel);
      return {name: channel, settings: {...options, ...(historyDays === undefined ? {} : {historyDays}), ...(slowmodeSeconds === undefined ? {} : {slowmodeSeconds}), ...(retentionDays === undefined ? {} : {retentionDays}), ...(overrides === undefined ? {} : {permissions: overrides})} as ChannelSpec};
    })};
  });
  const roles = value.roles ?? [];
  if (!Array.isArray(roles)) throw new Error('roles must be an array of role objects.');
  const seen = new Set<string>();
  const parsedRoles = roles.map(role => {
    if (!record(role)) throw new Error('Each role needs an object with a name.');
    const {permissions, ...settings} = role;
    fields(settings, {name: 128, imageURL: 4096, description: 4096, color: 7}, ['mentionable', 'displaySeparately'], 'Role');
    text(role.name, 'Role name', 128, true);
    if (seen.has(role.name!)) throw new Error(`Duplicate role name: ${role.name}.`);
    seen.add(role.name!);
    if (typeof role.color === 'string' && role.color.trim() && !/^#[a-f0-9]{6}$/i.test(role.color)) throw new Error('Role color must be #RRGGBB.');
    if (permissions === undefined) return settings as RoleSpec;
    if (!Array.isArray(permissions)) throw new Error('Role.permissions must be an array of names, for example ["viewChannels", "sendMessages"].');
    return {...settings, permissions: permissionMask(permissions as PermissionName[])} as RoleSpec;
  });
  const emojis = value.emojis ?? [];
  if (!Array.isArray(emojis)) throw new Error('emojis must be an array of emoji objects.');
  const names = new Set<string>();
  for (const emoji of emojis) {
    if (!record(emoji)) throw new Error('Each emoji needs a name and imageURL.');
    fields(emoji, {name: 32, imageURL: 4096}, [], 'Emoji');
    if (typeof emoji.name !== 'string' || !/^[A-Za-z0-9_]{1,32}$/.test(emoji.name)) throw new Error('Emoji name must be 1–32 ASCII letters, digits or underscores.');
    text(emoji.imageURL, `Emoji ${emoji.name}.imageURL`, 4096, true);
    if (names.has(emoji.name)) throw new Error(`Duplicate emoji name: ${emoji.name}.`);
    names.add(emoji.name);
  }
  const soundbites = value.soundbites ?? [];
  if (!Array.isArray(soundbites)) throw new Error('soundbites must be an array of soundbite objects.');
  const soundNames = new Set<string>();
  for (const sound of soundbites) {
    if (!record(sound)) throw new Error('Each soundbite needs a name and audioURL.');
    fields(sound, {name: 32, audioURL: 4096, imageURL: 4096}, [], 'Soundbite');
    if (typeof sound.name !== 'string' || !/^[A-Za-z0-9_]{1,32}$/.test(sound.name)) throw new Error('Soundbite name must be 1–32 ASCII letters, digits or underscores.');
    text(sound.audioURL, `Soundbite ${sound.name}.audioURL`, 4096, true);
    if (soundNames.has(sound.name)) throw new Error(`Duplicate soundbite name: ${sound.name}.`);
    soundNames.add(sound.name);
  }
  return {...(value.soundbites === undefined ? {} : {soundbites: soundbites as SoundbiteSpec[]}),
    ...(value.community === undefined ? {} : {community: value.community as CommunitySpec}),
    ...(rulesAndTerms === undefined ? {} : {rulesAndTerms}),
    ...(moderation === undefined ? {} : {moderation}), categories: parsed, roles: parsedRoles, emojis: emojis as EmojiSpec[]};
}

// Sync publishes definitions only; it never applies punishments.
function parseModeration(value: unknown): ModerationSpec | undefined {
  if (value === undefined) return undefined;
  if (!record(value)) throw new Error('moderation must contain reportTypes and defaultPunishments.');
  for (const key of Object.keys(value)) if (!['reportTypes', 'defaultPunishments'].includes(key)) throw new Error(`Unsupported moderation field: ${key}.`);
  const {reportTypes = [], defaultPunishments = []} = value;
  if (!Array.isArray(reportTypes) || !Array.isArray(defaultPunishments)) throw new Error('moderation.reportTypes and moderation.defaultPunishments must be arrays.');
  const names = new Set<string>();
  for (const preset of defaultPunishments) {
    if (!record(preset)) throw new Error('Each default punishment must be an object.');
    const {action, ...settings} = preset;
    fields(settings, {name:128, description:2048, publicReason:2048, privateGuidance:4096}, ['enabled'], 'Default punishment');
    text(preset.name, 'Default punishment name', 128, true);
    if (names.has(preset.name!)) throw new Error(`Duplicate default punishment: ${preset.name}.`);
    names.add(preset.name!);
    if (!record(action) || !['warning', 'restriction', 'channelBan', 'hideContent', 'requestSuspension', 'requestRemoval'].includes(String(action.kind))) throw new Error('Unknown default punishment action kind.');
    const allowed = action.kind === 'restriction' ? ['kind', 'deniedPermissions', 'durationSeconds', 'channel']
      : action.kind === 'channelBan' ? ['kind', 'durationSeconds', 'channel'] : ['kind'];
    for (const key of Object.keys(action)) if (!allowed.includes(key)) throw new Error(`Unsupported ${action.kind} action field: ${key}.`);
    if (action.durationSeconds !== undefined && action.durationSeconds !== null
      && (typeof action.durationSeconds !== 'number' || !Number.isSafeInteger(action.durationSeconds) || action.durationSeconds < 60 || action.durationSeconds > 31536000)) {
      throw new Error('durationSeconds must be null or a whole number from 60 to 31536000.');
    }
    if (action.channel !== undefined && action.channel !== null) text(action.channel, 'Punishment channel name', 128, true);
    if (action.kind === 'channelBan' && (typeof action.channel !== 'string' || !action.channel.trim())) throw new Error('channelBan needs a channel name.');
    if (action.kind === 'restriction') {
      if (!Array.isArray(action.deniedPermissions) || !action.deniedPermissions.length) throw new Error('restriction needs a nonempty deniedPermissions array of permission names.');
      const mask = BigInt(permissionMask(action.deniedPermissions as PermissionName[]));
      if (mask === 0n || mask >> 40n) throw new Error('Moderation restrictions support permission bits 0 through 39 only.');
    }
  }
  const reports = new Set<string>();
  for (const report of reportTypes) {
    if (!record(report)) throw new Error('Each report type must be an object.');
    const {targets, defaultPunishment, ...settings} = report;
    fields(settings, {name:128, description:2048}, ['enabled'], 'Report type');
    text(report.name, 'Report type name', 128, true);
    if (reports.has(report.name!)) throw new Error(`Duplicate report type: ${report.name}.`);
    reports.add(report.name!);
    if (!Array.isArray(targets) || !targets.length || new Set(targets).size !== targets.length
      || targets.some(target => !['member', 'post', 'attachment', 'channel'].includes(target))) throw new Error('Report targets must be a nonempty list of distinct member, post, attachment or channel values.');
    if (defaultPunishment !== undefined && defaultPunishment !== null
      && (typeof defaultPunishment !== 'string' || !names.has(defaultPunishment))) throw new Error('defaultPunishment must be null or the name of a configured default punishment.');
  }
  for (const definition of [...reportTypes, ...defaultPunishments]) {
    if (/[\u0000-\u001f\u007f-\u009f]/.test(definition.name)) throw new Error('Moderation names cannot contain control characters.');
    for (const key of ['description', 'publicReason', 'privateGuidance']) if (definition[key]?.includes('\0')) throw new Error(`Moderation ${key} cannot contain NUL.`);
  }
  for (const report of reportTypes) {
    const preset = defaultPunishments.find(preset => preset.name === report.defaultPunishment);
    if (preset?.action.kind === 'hideContent' && report.targets.some((target: string) => !['post', 'attachment'].includes(target))) {
      throw new Error('hideContent presets can only be linked to post or attachment report targets.');
    }
  }
  return {reportTypes, defaultPunishments} as ModerationSpec;
}

function parsePermissions(value: unknown, label: string): PermissionSpec[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error(`${label}.permissions must be an array of {role, allow, deny} or {memberId, allow, deny} objects.`);
  const seen = new Set<string>();
  return value.map(entry => {
    if (!record(entry)) throw new Error(`${label}.permissions needs override objects with a role or memberId.`);
    const {allow = [], deny = [], ...target} = entry;
    fields(target, {role: 128, memberId: 64}, [], `${label}.permissions`);
    if (Object.hasOwn(target, 'role') === Object.hasOwn(target, 'memberId')) throw new Error(`${label}: choose exactly one role or memberId per override.`);
    if (target.role !== undefined) text(target.role, `${label} role`, 128, true);
    if (target.memberId !== undefined && (typeof target.memberId !== 'string' || !/^[a-f0-9]{64}$/.test(target.memberId) || /^0+$/.test(target.memberId))) throw new Error(`${label}: memberId must be a nonzero 64-character lowercase hexadecimal member ID.`);
    const key = JSON.stringify(target);
    if (seen.has(key)) throw new Error(`${label}: duplicate permission target.`);
    seen.add(key);
    const allowed = permissionMask(allow as PermissionName[]), denied = permissionMask(deny as PermissionName[]);
    if (BigInt(allowed) & BigInt(denied)) throw new Error(`${label}: a permission cannot be both allowed and denied.`);
    return {...target, allow: allowed, deny: denied} as PermissionSpec;
  });
}
