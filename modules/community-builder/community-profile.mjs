import {readFile, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {terminalLog} from '@pulchra/standard-library/logging';
import {readJson, writeJson} from '@pulchra/standard-library/storage';

const configured = value => typeof value === 'string' && !!value.trim();
function snapshot(value) {
  if (!value || !/^(0|[1-9][0-9]*|[a-f0-9]{64})$/.test(value.revision) || typeof value.name !== 'string'
    || typeof value.description !== 'string' || ['has_icon','has_banner','can_edit'].some(key=>typeof value[key] !== 'boolean')) {
    throw new Error('Invalid community branding response.');
  }
  return value;
}

// Native normalizes image bytes, so remember the source hash only for the exact
// confirmed branding revision. A peer edit invalidates this conservative match.
export async function communityProfile(spec, setupFile, communityId, storage, call, write = false) {
  const fields = Object.keys(spec).filter(key=>configured(spec[key]));
  if (!fields.length) return {matched:0,total:0,updated:0,canEdit:true};
  let current;
  try {current = snapshot(await call({kind:'get'}));}
  catch (error) {
    if (error.status === 404) throw new Error('This bot host lacks the community branding endpoint. Update the native bot host.');
    throw error;
  }
  const checkpoint = new URL(`profile-${communityId}.json`,storage);
  const saved = await readJson(checkpoint);
  const known = saved?.revision === current.revision ? saved.images ?? {} : {};
  const images = {}, matches = {};
  for (const key of fields) {
    if (key === 'themeColor') {matches[key] = current.theme_color === spec.themeColor.toLowerCase(); continue;}
    if (key === 'name' || key === 'description') {matches[key] = current[key] === spec[key]; continue;}
    const kind = key === 'imageURL' ? 'icon' : 'banner', maximum = (kind === 'icon' ? 2 : 8) * 1024 * 1024;
    const source = spec[key];
    if (!isAbsolute(source) && /^[a-z][a-z0-9+.-]*:/i.test(source)) throw new Error(`${key} must be a local file path.`);
    const path = resolve(dirname(fileURLToPath(setupFile)),source);
    if ((await stat(path)).size > maximum) throw new Error(`Community ${kind} exceeds the ${maximum / 1024 / 1024} MiB limit.`);
    const bytes = await readFile(path);
    if (!bytes.length || bytes.length > maximum) throw new Error(`Community ${kind} must be nonempty and at most ${maximum / 1024 / 1024} MiB.`);
    images[kind] = {hash:createHash('sha256').update(bytes).digest('hex'),content:bytes.toString('base64')};
    matches[key] = current[`has_${kind}`] && known[kind] === images[kind].hash;
  }
  const matched = Object.values(matches).filter(Boolean).length;
  const result = {matched,total:fields.length,updated:0,canEdit:current.can_edit};
  if (!write || matched === fields.length) return result;
  if (!current.can_edit) throw new Error('Grant the bot Manage community profile permission to sync community settings.');
  const request = {kind:'update',expected_revision:current.revision,
    ...(configured(spec.themeColor) ? {theme_color:spec.themeColor.toLowerCase()} : {}),
    name:configured(spec.name) ? spec.name : current.name,
    description:configured(spec.description) ? spec.description : current.description,
    icon:images.icon && !matches.imageURL ? {kind:'replace',content_base64:images.icon.content} : {kind:'keep'},
    banner:images.banner && !matches.backgroundImageURL ? {kind:'replace',content_base64:images.banner.content} : {kind:'keep'}};
  // Updates have revision preconditions and are never automatically replayed.
  // A later click reads current state again after a conflict or uncertain reply.
  const confirmed = snapshot(await call(request));
  if (confirmed.name !== request.name || confirmed.description !== request.description
    || configured(spec.themeColor) && confirmed.theme_color !== request.theme_color
    || images.icon && !confirmed.has_icon || images.banner && !confirmed.has_banner) throw new Error('Community profile update could not be confirmed. Read the current state before retrying.');
  await writeJson(checkpoint,{revision:confirmed.revision,images:{...known,...Object.fromEntries(Object.entries(images).map(([kind,image])=>[kind,image.hash]))}});
  const labels = {imageURL:'icon', backgroundImageURL:'banner', themeColor:'theme color'};
  const changed = fields.filter(key=>!matches[key]).map(key=>labels[key] ?? key);
  terminalLog('Updated community ' + changed.join(', '), {source:'morsbot.community-builder', module:'community-builder',
    command:'community', fields:{event:'community_builder_change',kind:'profile',changed}});
  return {...result,updated:fields.length-matched};
}
