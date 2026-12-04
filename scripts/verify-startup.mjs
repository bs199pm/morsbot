// Live acceptance: run the real npm start, observe it, then stop through its runner.
// Requires the saved bot account and an online community peer; stop other Morsbot
// instances first. Diagnostics stay in the system temporary directory.
import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(tmpdir(), 'morsbot', 'startup-acceptance');
await mkdir(output, {recursive:true});
const observeMs = Number(process.env.MORSBOT_OBSERVE_MS ?? 65000);
assert.ok(Number.isSafeInteger(observeMs) && observeMs >= 60000, 'Acceptance requires at least 60 seconds after READY.');
const syncAll = process.argv.includes('--sync-all');
const syncChannels = syncAll || process.argv.includes('--sync-channels');
const launchArgs = process.argv.slice(2).filter(arg => !['--sync-channels', '--sync-all'].includes(arg));
if (syncChannels) {
  const wrapper = path.join(output, 'sync-channels.bot.mjs');
  const moduleUrl = name => pathToFileURL(path.join(root, name)).href;
  await writeFile(wrapper, `
import bot from ${JSON.stringify(moduleUrl('bot.mjs'))};
import {CommunitySync, sections} from ${JSON.stringify(moduleUrl('.build/modules/community-builder/sync.js'))};
import {parseSetup} from ${JSON.stringify(moduleUrl('.build/modules/community-builder/config.js'))};
import {readFile} from 'node:fs/promises';
const file = new URL(${JSON.stringify(moduleUrl('modules/community-builder/setup.json'))});
export default {...bot, async onReady(client, options) {
  await bot.onReady?.(client, options);
  setTimeout(async () => {
    try {
      const setup = parseSetup(JSON.parse(await readFile(file, 'utf8')));
      const work = new CommunitySync(client, setup, file, Date.now() + 240000, new URL('./uploads/', file));
      await work.assess();
      ${syncAll ? 'await work.runAll();' : "await work.run('channels');"}
      const status = await new CommunitySync(client, setup, file, Date.now() + 60000, new URL('./uploads/', file)).assess();
      for (const section of ${syncAll ? 'sections' : "['channels']"}) {
        if (status[section].error || (status[section].total && status[section].percent !== 100)) throw new Error(section + ' sync did not reach 100%: ' + JSON.stringify(status[section]));
      }
      console.log('ACCEPTANCE_SYNC_METRICS ' + JSON.stringify(Object.fromEntries(
        Object.entries(status).map(([key, {matched, total, blocked, percent}]) => [key, {matched, total, blocked, percent}]))));
      console.log('ACCEPTANCE_SYNC_COMPLETE');
    } catch (error) {console.error('ACCEPTANCE_SYNC_ERROR', error); process.emit('SIGINT');}
  }, 1000);
}};
`);
  launchArgs.push('-BotPath', wrapper);
}
const preload = path.join(output, 'stop-after-ready.mjs');
await writeFile(preload, `
const original = process.stdout.write;
let pending = '', timer, ready = false, synced = ${!syncChannels};
const deliveries = new Map();
let drainDeadline;
const finish = () => {
  drainDeadline ??= Date.now() + 60000;
  if ([...deliveries.values()].some(count => count > 0) && Date.now() < drainDeadline) {
    timer = setTimeout(finish, 250);
    timer.unref();
  } else process.emit('SIGINT');
};
process.stdout.write = function(chunk, ...args) {
  pending = (pending + String(chunk)).slice(-4096);
  for (const match of pending.matchAll(/(presence-sync|inventory-sync) event=\\w+(?: reason=\\w+)? pending=(\\d+)/g))
    deliveries.set(match[1], Number(match[2]));
  ready ||= pending.includes('5/5 READY');
  synced ||= pending.includes('ACCEPTANCE_SYNC_COMPLETE');
  if (!timer && ready && synced) {
    timer = setTimeout(finish, ${observeMs});
    timer.unref();
  }
  return original.call(this, chunk, ...args);
};
`);
const npm = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const child = spawn(process.execPath, [npm, 'start', '--', ...launchArgs], {
  cwd:root, windowsHide:true, stdio:['ignore','pipe','pipe'],
  env:{...process.env, NO_COLOR:'1', NODE_OPTIONS:`${process.env.NODE_OPTIONS ?? ''} --import="${pathToFileURL(preload).href}"`},
});
const startedAt = performance.now();
let log = '', timedOut = false, readyAfterMs = null, observationStartedAt = null;
for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
  const text = chunk.toString(); log += text; process.stdout.write(text);
  if (readyAfterMs === null && log.includes('5/5 READY')) readyAfterMs = Math.round(performance.now() - startedAt);
  if (observationStartedAt === null && readyAfterMs !== null
      && (!syncChannels || log.includes('ACCEPTANCE_SYNC_COMPLETE'))) observationStartedAt = performance.now();
});
const timeout = setTimeout(() => {
  timedOut = true;
  execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {windowsHide:true, stdio:'ignore'});
}, observeMs + 420000);
const code = await new Promise((resolve, reject) => {child.once('error', reject); child.once('close', resolve);});
const observedMs = observationStartedAt === null ? 0 : Math.round(performance.now() - observationStartedAt);
clearTimeout(timeout);
await writeFile(path.join(output, 'latest.log'), log);
const problems = log.split(/\r?\n/).filter(line => /\b(?:warn(?:ing)?|error|conflict)\b|retry_status=|event=expired/i.test(line));
if (syncChannels && !log.includes('ACCEPTANCE_SYNC_COMPLETE')) problems.push('Requested sync did not complete and assess as 100% matched.');
if (!/member-policy event=sync\b[^\r\n]*\breason=ok\b/.test(log)) problems.push('No successful community peer synchronization observed.');
// A retry notice is acceptable only if the native worker confirms delivery
// recovered. Silence after a deferred failure must not pass this acceptance.
for (const worker of ['presence-sync', 'inventory-sync']) {
  const deliveries = [...log.matchAll(new RegExp(`${worker} event=\\w+(?: reason=\\w+)? pending=(\\d+)`, 'g'))];
  if (deliveries.length && Number(deliveries.at(-1)[1]) !== 0) problems.push(`${worker} synchronization did not recover before shutdown.`);
}
if (observedMs < observeMs) problems.push(`Observation ended early: ${observedMs}ms of ${observeMs}ms.`);
const passed = !timedOut && code === 0 && log.includes('5/5 READY') && log.includes('Bot stopped.') && problems.length === 0;
const metrics = log.match(/^ACCEPTANCE_SYNC_METRICS (.+)$/m)?.[1];
await writeFile(path.join(output, 'latest.json'), JSON.stringify({passed, code, timedOut, readyAfterMs, observeMs, observedMs, syncChannels, syncAll,
  metrics: metrics ? JSON.parse(metrics) : undefined, problems, checkedAt:new Date().toISOString()}, null, 2));
assert.ok(passed, `Startup acceptance failed: ${problems.length} diagnostic lines; see ${path.join(output, 'latest.log')}`);
console.log(`PASS: npm start reached READY, stayed online for ${observeMs / 1000}s with zero warnings/errors/conflicts, and shut down cleanly.`);
