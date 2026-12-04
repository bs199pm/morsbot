import {readFile, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';

// Only the administrator's local setup file supplies paths; embed arguments never do.
export async function communityImage(path, baseUrl, communityId, channelId) {
  if (/^[a-z]+:\/\//i.test(path)) throw new Error('imageURL must be a local file path.');
  const file = isAbsolute(path) ? path : new URL(path, baseUrl);
  if ((await stat(file)).size > 2 * 1024 * 1024) throw new Error('Channel image exceeds the 2 MiB upload limit.');
  const bytes = await readFile(file);
  if (bytes.length > 2 * 1024 * 1024) throw new Error('Channel image exceeds the 2 MiB upload limit.');
  // Keep channel-icon uploads distinct from images normalized by the old embed route.
  const operationId = createHash('sha256').update('morsbot-community-icon-v2\0').update(communityId).update(channelId).update(bytes).digest('hex');
  return {operationId, content: bytes.toString('base64')};
}
