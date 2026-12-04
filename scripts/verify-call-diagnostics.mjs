// Read-only live acceptance using the saved bot account and normal launcher.
// The deliberately inaccessible channel must return a diagnosed denial.
import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, '.test-output');
await mkdir(output, {recursive:true});
const botPath = path.join(output, 'call-diagnostics.bot.mjs');
await writeFile(botPath, `
import assert from 'node:assert/strict';
import bot from '../bot.mjs';
export default {...bot, async onReady(client) {
 try {
  await client.call.request({contract:'calls_v1',message:{kind:'handshake_request',args:{value:{extension:'pulchra.calls.v1'}}}});
  await assert.rejects(client.call.request({contract:'calls_v1',message:{kind:'details_request',args:{value:{channel_id:'channel05_'+'f'.repeat(64)}}}}), error => {
   assert.equal(error.status,403);
   assert.equal(error.error.reason,'call_join_denied');
   assert.equal(error.error.operation,'calls.details');
   assert.equal(error.error.failed_check,'join_authority');
   assert.equal(error.error.channel_id,'channel05_'+'f'.repeat(64));
   assert.equal(error.error.retry,'never');
   assert.match(error.error.correlation_id,/^correlation_native-/);
   assert.match(error.message,/call_join_denied/);
   console.log('CALL_DIAGNOSTICS_RESULT '+JSON.stringify(error.error));
   return true;
  });
 } catch(error) { process.exitCode=1; console.error(error); }
 finally { process.emit('SIGINT'); }
}};
`);
const npm = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const child = spawn(process.execPath, [npm,'start','--','-BotPath',botPath], {
 cwd:root, windowsHide:true, stdio:['ignore','pipe','pipe'], env:{...process.env,NO_COLOR:'1'},
});
let log='';
for (const stream of [child.stdout,child.stderr]) stream.on('data', chunk=>{log+=chunk;process.stdout.write(chunk);});
const timer=setTimeout(()=>execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}),180000);
let code;
try { code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);}); }
finally { clearTimeout(timer); }
await writeFile(path.join(output,'call-diagnostics.log'),log);
assert.equal(code,0);
const result=JSON.parse(/^CALL_DIAGNOSTICS_RESULT (.+)$/m.exec(log)?.[1] ?? 'null');
assert.ok(result,'The actual HTTP call must produce a structured diagnosis.');
const native=log.split(/\r?\n/).find(line=>line.includes('[NATIVE ERROR]') && line.includes(result.correlation_id));
assert.ok(native?.includes('call_join_denied'),'Native and client errors must share the same reason and correlation ID.');
assert.ok(log.includes('Bot stopped.'),'The test must shut down cleanly.');
console.log('PASS: real call-details denial preserves its reason, failed check, channel, retry class and correlation ID through native HTTP and SDK logging.');
