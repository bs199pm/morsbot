import {readFile, stat, mkdir, writeFile, rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

// Keep the exact request across uncertain uploads, source edits and process restarts.
// Existing emoji names are immutable through the bot API.
function checkpoint(spec, communityId, authorId, storage) {
  const key = createHash('sha256').update(JSON.stringify([communityId, authorId, spec.name])).digest('hex');
  return {key, file: new URL(`${key}.json`, storage)};
}
export async function discardRejectedEmoji(spec, communityId, authorId, storage) {
  await rm(checkpoint(spec, communityId, authorId, storage).file, {force: true});
}
export async function communityEmoji(spec, setupFile, communityId, authorId, storage) {
  const {key, file} = checkpoint(spec, communityId, authorId, storage);
  try {return JSON.parse(await readFile(file, 'utf8'));}
  catch (error) {if (error.code !== 'ENOENT') throw error;}
  if (!isAbsolute(spec.imageURL) && /^[a-z][a-z0-9+.-]*:/i.test(spec.imageURL)) throw new Error('imageURL must be a local file path.');
  const path = resolve(dirname(fileURLToPath(setupFile)), spec.imageURL);
  if ((await stat(path)).size > 2 * 1024 * 1024) throw new Error('Emoji image exceeds the 2 MiB upload limit.');
  const bytes = await readFile(path);
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) throw new Error('Emoji image must be nonempty and at most 2 MiB.');
  const operation_id = createHash('sha256').update('morsbot-community-emoji-v1\0').update(key).update(bytes).digest('hex');
  const request = {operation_id, name: spec.name, content_base64: bytes.toString('base64')};
  await mkdir(storage, {recursive: true});
  // Exclusive creation avoids replacing a request that another caller has already sent.
  try {await writeFile(file, JSON.stringify(request), {flag: 'wx', flush: true});}
  catch (error) {if (error.code !== 'EEXIST') throw error; return JSON.parse(await readFile(file, 'utf8'));}
  return request;
}
