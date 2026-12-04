import assert from 'node:assert/strict';
import test from 'node:test';
import {Controller} from '../desktop/controller.mjs';
import {createLogRecord, createTerminalLog, logNativeDiagnostic, logError} from '@pulchra/standard-library/logging';

test('native records retain original metadata through SDK and desktop, independent of message text', () => {
 const controller = new Controller({directory:'.test-output/log-unit',runtime:'.'});
 const id='a'.repeat(64), timestamp=Math.floor(Date.now()/1000)-10;
 const native=createLogRecord('Recovered from error; [community:fake] is just text', {
  source:'native',timestamp,level:'info',communityId:id,fields:{durationMs:42,operation:'sync'},correlationId:'request-1'});
 const output={write:line=>controller.receiveLog(line,'stderr')};
 logNativeDiagnostic(JSON.stringify(native),createTerminalLog({stdout:output,stderr:output}));
 assert.deepEqual(controller.state().logs[0],{...native,morsbotVersion:controller.version});
 controller.settings.communities=[{id,name:'Renamed'}];
 assert.equal(controller.state().logs[0].communityId,id);
 assert.equal(controller.state().communities[0].history.info,1);
 controller.receiveLog('[ERROR] unstructured text','stderr');
 assert.equal(controller.state().logs.at(-1).fields.event,'invalid_worker_log');
});

test('desktop groups repeated worker diagnostics without exposing stderr or losing structured errors', () => {
 const controller = new Controller({directory:'.test-output/log-unit',runtime:'.'});
 const diagnostics = new Map();
 const receive = line => controller.receiveLog(line,'stderr',diagnostics);
 const crashpad = '[1126/142902.607:ERROR:third_party\\crashpad\\registration_protocol_win.cc:108] private text';
 for(let i=0;i<50;i++) receive(crashpad);
 receive(' ');
 receive(JSON.stringify(createLogRecord('Command failed',{source:'morsbot.worker',level:'error'})));
 receive('{"secret":"private text"}');
 const logs = controller.state().logs;
 assert.deepEqual(logs.map(row=>row.fields.event ?? row.text),
   ['worker_runtime_diagnostic','Command failed','worker_runtime_diagnostic','invalid_worker_log']);
 assert.equal(logs[0].fields.component,'registration_protocol_win.cc');
 assert.equal(logs[0].level,'error');
 assert.equal(logs[2].fields.repeats,49);
 assert.equal(logs[3].fields.reason,'invalid_schema');
 assert.doesNotMatch(JSON.stringify(logs),/private text/);
});

test('structured errors and new fields survive; secrets are redacted recursively', () => {
 const controller=new Controller({directory:'.test-output/log-unit',runtime:'.'});
 logError((text,options)=>controller.log(text,options),'send',Object.assign(new Error('Unavailable'),{code:'ECONNRESET'}),{attempt:3});
 const entry=controller.state().logs[0];
 assert.equal(entry.level,'error'); assert.equal(entry.fields.error.code,'ECONNRESET');assert.equal(entry.fields.attempt,3);
 controller.log('Join pulchra://join/private', {fields:{token:'private',nested:{invite:'pulchra://join/private',durationMs:12}}});
 const redacted=controller.state().logs.at(-1);
 assert.equal(redacted.fields.token,'[redacted]'); assert.equal(redacted.fields.nested.durationMs,12);
 assert.doesNotMatch(JSON.stringify(redacted),/private/);
});


test('command attribution reaches desktop state through the worker JSON protocol', async () => {
 const {measureCommand} = await import('../.build/modules/command-metrics.js');
 const controller = new Controller({directory:'.test-output/log-unit',runtime:'.'});
 const stream = {write:line=>controller.receiveLog(line,'stdout')};
 const log = createTerminalLog({stdout:stream,stderr:stream});
 const id = c=>c.repeat(64);
 const client = {communityId:'scope_'+'a'.repeat(52)};
 await measureCommand('music','music manage',{client,id:id('e'),userId:id('f')},async()=>{
   await Promise.resolve();
   log('Playback ready');
 });
 const record=controller.state().logs.at(-1);
 assert.equal(record.module,'music');assert.equal(record.command,'music manage');
 assert.equal(record.invocationId,id('e'));assert.equal(record.communityId,client.communityId);
});
