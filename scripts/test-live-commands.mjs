import {spawn} from 'node:child_process';
import {access} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cases = [
  'ai-reply', 'music', 'managed-commands', 'module-commands', 'community-builder',
  'reset', 'multiplayer', 'public-poll', 'reaction-activity', 'starboard',
  'member-notices', 'trial-vote', 'late-menu',
];
const requested = process.argv.slice(2);
if (requested.some(name => !cases.includes(name))) {
  throw Error('Available checks: ' + cases.join(', '));
}
const selected = requested.length ? [...new Set(requested)] : cases;
const env = {...process.env};
env.PULCHRA_ACCEPTANCE_ROOT ||= path.join(os.tmpdir(), 'pulchra-morsbot-acceptance');
if (selected.includes('ai-reply') || selected.includes('module-commands')) {
  const model = path.resolve(env.MORSBOT_TEST_MODEL || path.join(root, 'AI/desktop/model.gguf'));
  await access(model).catch(() => {
    throw Error('Set MORSBOT_TEST_MODEL to a readable GGUF, or provide AI/desktop/model.gguf.');
  });
  env.MORSBOT_TEST_MODEL = model;
}

const suiteStart = performance.now();
let passed = 0;
for (const name of selected) {
  console.log('Running Morsbot command check: ' + name);
  const start = performance.now();
  const child = spawn(process.execPath, ['--test', '--test-reporter=tap', 'test/central-' + name + '.acceptance.mjs'], {
    cwd: root, env, stdio: 'inherit', windowsHide: true,
  });
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => resolve(code ?? 1));
  });
  if (code !== 0) {
    process.exitCode = code;
    break;
  }
  passed++;
  console.log(name + ' passed in ' + ((performance.now() - start) / 1000).toFixed(1) + 's');
}
console.log(passed + '/' + selected.length + ' command files passed in ' +
  ((performance.now() - suiteStart) / 60000).toFixed(1) + ' minutes.');
