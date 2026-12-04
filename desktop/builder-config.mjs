import {readFile, writeFile, rename, mkdir, stat} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseSetup} from '../.build/modules/community-builder/config.js';

export function validateSetupText(text) {
  if(typeof text !== 'string' || Buffer.byteLength(text) > 4*1024*1024) throw new Error('setup.json must be text no larger than 4 MiB.');
  let value;
  try {value = JSON.parse(text.replace(/^\uFEFF/, ''));}
  catch(error) {throw new Error(`Invalid JSON: ${error.message}`);}
  parseSetup(value); // Validate the source shape; never serialize the transformed runtime model.
  return value;
}
const json = value => JSON.stringify(value, null, 2)+'\n';
function mediaReferences(value, result = []) {
  if(Array.isArray(value)) value.forEach(item => mediaReferences(item,result));
  else if(value && typeof value === 'object') for(const [key,item] of Object.entries(value)) {
    if(['imageURL','backgroundImageURL','audioURL'].includes(key) && typeof item === 'string' && item) result.push({object:value,key,source:item});
    else mediaReferences(item,result);
  }
  return result;
}
async function mediaFiles(value, base) {
  const files = [];
  for(const reference of mediaReferences(value)) {
    if(/^[a-z]+:\/\//i.test(reference.source)) throw new Error(`Use a local media file: ${reference.source}`);
    const source = path.resolve(base, reference.source), extension = path.extname(source).toLowerCase();
    const allowed = reference.key === 'audioURL' ? ['.mp3','.wav','.ogg','.opus','.m4a','.aac','.flac','.mp4','.webm'] : ['.png','.jpg','.jpeg','.gif','.webp'];
    if(!allowed.includes(extension)) throw new Error(`Unsupported media file: ${reference.source}`);
    let info;
    try {info = await stat(source);} catch {throw new Error(`Media file not found: ${reference.source}`);}
    if(!info.isFile() || info.size > 64*1024*1024) throw new Error(`Media must be a file no larger than 64 MiB: ${reference.source}`);
    files.push({...reference, source, extension});
  }
  return files;
}
async function relocateMedia(value, from, to) {
  const files = await mediaFiles(value, from); // Resolve all dependencies before copying any.
  for(const file of files) {
    const bytes = await readFile(file.source);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const relative = `assets/community-builder/${digest}${file.extension}`;
    const destination = path.join(to, relative);
    await mkdir(path.dirname(destination), {recursive:true});
    try {await writeFile(destination, bytes, {flag:'wx'});}
    catch(error) {
      if(error.code !== 'EEXIST') throw error;
      if(!bytes.equals(await readFile(destination))) throw new Error(`An existing asset differs: ${relative}`);
    }
    file.object[file.key] = relative;
  }
  return json(value);
}
export class BuilderConfig {
  constructor(file) {this.file = file;}
  async read() {return {text:await readFile(this.file,'utf8'), file:this.file};}
  async save(text) {
    const value = validateSetupText(text);
    await mediaFiles(value, path.dirname(this.file));
    await writeFile(this.file+'.tmp', json(value));
    await rename(this.file+'.tmp',this.file);
    return this.read();
  }
  async importFrom(file) {
    const info = await stat(file);
    if(info.size > 4*1024*1024) throw new Error('setup.json must be no larger than 4 MiB.');
    const value = validateSetupText(await readFile(file,'utf8'));
    return {text:await relocateMedia(value,path.dirname(file),path.dirname(this.file))};
  }
  async exportTo(text, file) {
    const value = validateSetupText(text);
    const portable = await relocateMedia(value,path.dirname(this.file),path.dirname(file));
    await writeFile(file, portable);
    return {canceled:false};
  }
}
