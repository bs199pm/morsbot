import {open, rename, rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
export async function downloadFile(item, directory, signal, progress, fetcher = fetch) {
  const destination = path.join(directory, item.file), temporary = destination + '.part';
  const response = await fetcher(item.url, {signal});
  if(!response.ok || !response.body) throw new Error(`Download failed (${response.status}). Please try again.`);
  const file = await open(temporary, 'w'), hash = createHash('sha256'); let bytes = 0;
  try {
    for await (const chunk of response.body) {
      signal?.throwIfAborted(); bytes += chunk.length;
      if(bytes > item.size) throw new Error('Download size does not match the verified package.');
      hash.update(chunk); await file.writeFile(chunk); progress(bytes);
    }
    if(bytes !== item.size || hash.digest('hex') !== item.sha256) throw new Error('Download verification failed. No AI files were installed.');
    await file.close(); await rename(temporary, destination);
  } catch(error) {await file.close().catch(() => {}); await rm(temporary, {force:true}); throw error;}
}
