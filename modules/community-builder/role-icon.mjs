import {readFile, stat} from 'node:fs/promises';
import {isAbsolute, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
export async function roleIcon(source, setupFile, asset) {
  if (!source?.trim()) return undefined;
  if (!isAbsolute(source) && /^[a-z][a-z0-9+.-]*:/i.test(source)) throw new Error('Role imageURL must be a local file path.');
  const path = resolve(dirname(fileURLToPath(setupFile)), source);
  if ((await stat(path)).size > 2 * 1024 * 1024) throw new Error('Role icon exceeds 2 MiB.');
  const bytes = await readFile(path);
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) throw new Error('Role icon must be nonempty and at most 2 MiB.');
  const supported = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    || bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    || ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))
    || (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP');
  if (!supported) throw new Error('Role icon must be PNG, JPEG, GIF, or WebP.');
  const result = await asset.roleIconImages({content_base64: bytes.toString('base64'), crop: {x: 0.5, y: 0.5, zoom: 1}});
  if (typeof result?.icon_image !== 'string' || !result.icon_image) throw new Error('The host did not return a role icon.');
  return result.icon_image;
}
