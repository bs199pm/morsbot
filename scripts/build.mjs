import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readdir, mkdir, copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const root = new URL('../', import.meta.url);
const compiler = spawn(process.execPath, [fileURLToPath(new URL('node_modules/typescript/bin/tsc', root)),
  '--project', fileURLToPath(new URL('tsconfig.json', root))],
{cwd: fileURLToPath(root), windowsHide: true, stdio: 'inherit'});
const [code] = await once(compiler, 'close');
if (code !== 0) process.exit(code ?? 1);

// Templates and styles stay beside their compiled component's import.meta.url.
async function copyAssets(directory = 'modules/') {
  let entries;
  try { entries = await readdir(new URL(directory, root), {withFileTypes: true}); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const entry of entries) {
    const relative = directory + entry.name;
    if (entry.isDirectory()) await copyAssets(relative + '/');
    else if (entry.isFile() && /\.(html|css|m?js)$/.test(entry.name) && !entry.name.endsWith('.test.mjs')) {
      const destination = new URL('.build/' + relative, root);
      await mkdir(new URL('./', destination), {recursive: true});
      await copyFile(new URL(relative, root), destination);
    }
  }
}
await copyAssets();
