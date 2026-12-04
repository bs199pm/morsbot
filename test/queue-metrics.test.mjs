import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Controller} from '../desktop/controller.mjs';
import {createLogRecord} from '@pulchra/standard-library/logging';

test('queue gauges aggregate communities and history survives restart without restoring a stale gauge',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'morsbot-queue-'));
  const controller=new Controller({directory,runtime:process.cwd()});await controller.init();
  t.after(async()=>{await controller.stop();await rm(directory,{recursive:true,force:true});});
  const emit=(community,fields)=>controller.receiveLog(JSON.stringify(createLogRecord('Command queue sample',{source:'sdk.command_queue',communityId:community.repeat(64),fields})),'stdout');
  emit('a',{depth:200});emit('b',{depth:3});emit('a',{depth:199,waitMs:10});emit('a',{depth:0,waitMs:90});emit('b',{depth:0});
  const metrics=controller.state().metrics;
  assert.equal(metrics.queueDepth,0);assert.equal(metrics.queueWaitSamples,2);assert.equal(metrics.queueWaitTotalMs,100);
  assert.equal(Math.max(...metrics.buckets.map(b=>b.queueDepthMax||0)),203);
  assert.equal(controller.logs.length,0,'Metric samples do not flood the log table');
  emit('a',{depth:-1,waitMs:5});assert.equal(controller.state().metrics.queueWaitSamples,2);
  await controller.stop();
  const reopened=new Controller({directory,runtime:process.cwd()});await reopened.init();
  assert.equal(reopened.state().metrics.queueDepth,null);
  assert.equal(reopened.state().metrics.queueWaitTotalMs,100);
  assert.equal(reopened.state().metrics.queueWaitSamples,2);await reopened.stop();
});

test('live queue rows keep original timestamps and remove started commands independently per community',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'morsbot-queue-rows-'));
  const controller=new Controller({directory,runtime:process.cwd()});await controller.init();
  t.after(async()=>{await controller.stop();await rm(directory,{recursive:true,force:true});});
  const emit=(community,fields)=>controller.log('Queue',{source:'sdk.command_queue',communityId:community.repeat(64),fields});
  const queued={id:'1'.repeat(64),command:'music play',requestedAt:1000,expiresAt:61000};
  emit('a',{depth:1,queued:[queued]});emit('b',{depth:1,queued:[{...queued,requestedAt:500}]});
  assert.deepEqual(controller.state().queuedCommands.map(r=>r.communityId),['b'.repeat(64),'a'.repeat(64)]);
  assert.equal(controller.state().queuedCommands[0].requestedAt,500);
  emit('a',{depth:0,removed:queued.id});assert.equal(controller.state().queuedCommands.length,1);
  emit('b',{depth:0,reset:true});assert.equal(controller.state().queuedCommands.length,0);
  emit('a',{depth:1,queued:[{...queued,id:'2'.repeat(64),requestedAt:null}]});
  assert.equal(controller.logs.at(-1).requestedAt,null,'Missing request timestamps are not replaced with receipt time');
  emit('a',{depth:0,reset:true});
  await controller.stop();
  const reopened=new Controller({directory,runtime:process.cwd()});await reopened.init();
  assert.deepEqual(reopened.state().queuedCommands,[]);assert.equal(reopened.state().queueDetailsAvailable,false);await reopened.stop();
});
