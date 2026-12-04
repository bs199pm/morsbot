import path from 'node:path';
import {readdir, readFile} from 'node:fs/promises';

export function distDirectory(root, version) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error('Invalid package version.');
  return path.join(root, 'dist', `v${version}`);
}

export async function latestLocalRelease(root) {
  const dist = path.join(root, 'dist');
  let entries;
  try {entries = await readdir(dist, {withFileTypes:true});}
  catch (error) {if (error.code === 'ENOENT') return; throw error;}
  // Include the last flat-layout release so upgrading preserves the version baseline.
  const directories = [dist, ...entries.filter(e => e.isDirectory() && /^v\d+\.\d+\.\d+$/.test(e.name)).map(e => path.join(dist,e.name))];
  const releases = [];
  for (const directory of directories) {
    let manifest;
    try {manifest = JSON.parse(await readFile(path.join(directory,'release.json'),'utf8'));}
    catch (error) {if (error.code === 'ENOENT') continue; throw error;}
    const expected = distDirectory(root, manifest.version);
    if (directory !== dist && directory !== expected) throw new Error('Release directory/version mismatch.');
    releases.push({directory, manifest});
  }
  return releases.sort((a,b) => {
    const left=a.manifest.version.split('.').map(Number), right=b.manifest.version.split('.').map(Number);
    return left[0]-right[0] || left[1]-right[1] || left[2]-right[2];
  }).at(-1);
}
