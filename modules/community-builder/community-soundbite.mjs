import {readFile, stat, mkdir, writeFile, rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';

function checkpoint(spec, communityId, authorId, storage) {
  const key = createHash('sha256').update(JSON.stringify(['soundbite', communityId, authorId, spec.name])).digest('hex');
  return {key, file: new URL(`soundbite-${key}.json`, storage)};
}
async function localBytes(source, setupFile, maximum) {
  if (!isAbsolute(source) && /^[a-z][a-z0-9+.-]*:/i.test(source)) throw new Error('Soundbite paths must be local files.');
  const path = resolve(dirname(fileURLToPath(setupFile)), source);
  if ((await stat(path)).size > maximum) throw new Error(`Soundbite file exceeds ${maximum / 1024 / 1024} MiB: ${source}`);
  const bytes = await readFile(path);
  if (!bytes.length || bytes.length > maximum) throw new Error(`Soundbite file must be nonempty and at most ${maximum / 1024 / 1024} MiB.`);
  return bytes;
}
async function wav(bytes) {
  const executable = resolve(process.env.PULCHRA_MEDIA_TOOLS ??
    fileURLToPath(new URL('../../../bin/media-tools/', import.meta.url)), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  const pcm = await new Promise((resolve, reject) => {
    const child = execFile(executable, ['-v', 'error', '-protocol_whitelist', 'pipe', '-i', 'pipe:0',
      '-map', '0:a:0', '-t', '10', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'],
    {encoding: 'buffer', windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024},
    (error, stdout) => error ? reject(new Error('Could not decode soundbite audio. Choose a playable audio file.')) : resolve(stdout));
    child.stdin.on('error', () => {});
    child.stdin.end(bytes);
  });
  if (!pcm.length || pcm.length > 960000 || pcm.length % 2) throw new Error('Invalid soundbite audio sample count.');
  // A pipe WAV uses unknown lengths; write exact RIFF/data lengths for the native validator.
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(48000, 24); header.writeUInt32LE(96000, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
export async function discardRejectedSoundbite(spec, communityId, authorId, storage) {
  await rm(checkpoint(spec, communityId, authorId, storage).file, {force: true});
}
export async function communitySoundbite(spec, setupFile, communityId, authorId, storage) {
  const {key, file} = checkpoint(spec, communityId, authorId, storage);
  try {return JSON.parse(await readFile(file, 'utf8'));}
  catch (error) {if (error.code !== 'ENOENT') throw error;}
  const audio = await wav(await localBytes(spec.audioURL, setupFile, 20 * 1024 * 1024));
  const image = spec.imageURL?.trim() ? await localBytes(spec.imageURL, setupFile, 2 * 1024 * 1024) : undefined;
  const operation_id = createHash('sha256').update('morsbot-community-soundbite-v1\0').update(key)
    .update(audio).update(image ?? Buffer.alloc(0)).digest('hex');
  const request = {operation_id, name: spec.name, content_base64: audio.toString('base64'),
    ...(image ? {image_base64: image.toString('base64')} : {})};
  await mkdir(storage, {recursive: true});
  try {await writeFile(file, JSON.stringify(request), {flag: 'wx', flush: true});}
  catch (error) {if (error.code !== 'EEXIST') throw error; return JSON.parse(await readFile(file, 'utf8'));}
  return request;
}
