import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {isLogRecord} from '@pulchra/standard-library/logging';

test('native executable emits structured JSON directly before SDK or desktop ingestion', () => {
 const binary=fileURLToPath(new URL('../node_modules/@pulchra/standard-library/bin/pulchra-host.exe',import.meta.url));
 const started=Math.floor(Date.now()/1000);
 const child=spawnSync(binary,['invalid-argument'],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.equal(child.status,1); assert.equal(child.stdout,'');
 const lines=child.stderr.trim().split(/\r?\n/);assert.ok(lines.length>0);
 for(const line of lines) {
  const record=JSON.parse(line); assert.ok(isLogRecord(record));assert.equal(record.source,'native');
  assert.equal(record.level,'error'); assert.equal(record.communityId,null);assert.ok(record.location.file);
  assert.ok(record.timestamp>=started); assert.ok(record.timestamp<=Math.floor(Date.now()/1000));
 }
});
