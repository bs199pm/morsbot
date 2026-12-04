import {execFile} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// The host accepts finished 3:1 banners. The builder also accepts source photos.
export async function prepareCommunityBanner(contentBase64, signal) {
  const input = Buffer.from(contentBase64, 'base64');
  const directory = process.env.PULCHRA_MEDIA_TOOLS ?? fileURLToPath(new URL('../bin/media-tools/', import.meta.url));
  const run = (tool, args) => new Promise((resolve, reject) => {
    const exe = path.join(directory, process.platform === 'win32' ? tool + '.exe' : tool);
    const child = execFile(exe, ['-v', 'error', '-protocol_whitelist', 'pipe', '-threads', '1',
      '-max_pixels', '4194304', '-max_alloc', '16777216', ...args],
    {signal, windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024, encoding: 'buffer'},
    (error, stdout) => error ? reject(new Error('Could not read the community banner image.', {cause: error})) : resolve(stdout));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
  const probe = await run('ffprobe', ['-count_frames', '-show_entries', 'stream=width,height,nb_read_frames',
    '-of', 'json', '-i', 'pipe:0']);
  const {streams} = JSON.parse(probe);
  if (streams.length !== 1) throw Error('Choose a single image for the community banner.');
  const {width, height, nb_read_frames} = streams[0];
  if (width === 3 * height) return contentBase64;
  if (nb_read_frames !== '1') throw Error('Crop the animated community banner to a 3:1 aspect ratio.');
  const h = Math.min(Math.floor(width / 3), height);
  if (h < 1) throw Error('The community banner must be at least three pixels wide.');
  const outHeight = Math.min(h, 200);
  const image = await run('ffmpeg', ['-i', 'pipe:0', '-frames:v', '1', '-vf',
    `format=rgba,crop=${3*h}:${h}:exact=1,scale=${3*outHeight}:${outHeight}:flags=lanczos`,
    '-map_metadata', '-1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']);
  return image.toString('base64');
}
