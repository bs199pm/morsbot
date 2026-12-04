import {readFile, writeFile, rename, stat} from 'node:fs/promises';
import {parseReactionRoles} from '../.build/modules/roles.js';

async function validated(text) {
  if(typeof text !== 'string' || Buffer.byteLength(text)>4*1024*1024) throw new Error('reaction_roles.json must be text no larger than 4 MiB.');
  let value;
  try {value=JSON.parse(text.replace(/^\uFEFF/,''));}
  catch(error) {throw new Error(`Invalid JSON: ${error.message}`);}
  // Save the runtime's normalized groups, including stable IDs for new groups.
  return JSON.stringify(await parseReactionRoles(value),null,2)+'\n';
}
export class RolesConfig {
  constructor(file) {this.file=file;}
  async read() {return {text:await readFile(this.file,'utf8'),file:this.file};}
  async save(text) {
    const contents=await validated(text);
    await writeFile(this.file+'.tmp',contents);
    await rename(this.file+'.tmp',this.file);
    return this.read();
  }
  async importFrom(file) {
    if((await stat(file)).size>4*1024*1024) throw new Error('reaction_roles.json must be no larger than 4 MiB.');
    return {text:await validated(await readFile(file,'utf8'))};
  }
  async exportTo(text,file) {
    await writeFile(file,await validated(text));
    return {canceled:false};
  }
}
