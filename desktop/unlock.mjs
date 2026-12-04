import {readFile} from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

// Account authentication and native profile unlock are separate host operations.
// Negotiate against Morsbot's installed schema before requesting profile access.
export async function unlockProfile(host) {
  const bytes = await readFile(new URL(import.meta.resolve('@pulchra/standard-library/app-api.schema.json')));
  const properties = JSON.parse(bytes).$defs.HandshakeRequest.properties;
  const binding = Object.fromEntries(Object.entries(properties).map(([key, schema]) => [key,
    key === 'schema_sha256' ? createHash('sha256').update(bytes).digest('hex') :
    key === 'required_protocol_features' ? schema.prefixItems.map(item => item.const) : schema.const]));
  if(Object.values(binding).some(value => value === undefined)) throw new Error('Unsupported native handshake schema.');
  await host.request('core.handshake', binding);
  const result = await host.request('core.command', {
    correlation_id:`correlation_${randomUUID()}`, idempotency_key:`idempotency_${randomUUID()}`,
    command:{kind:'begin_unlock', args:{method:'operating_system'}},
  });
  if(result.kind !== 'accepted') throw new Error('Native profile unlock was not accepted.');
  const operationId = result.args.receipt.operation_id;
  const deadline = Date.now() + 15000;
  while(Date.now() < deadline) {
    const result = await host.request('core.query', {correlation_id:`correlation_${randomUUID()}`,
      query:{kind:'operation_status', args:{operation_id:operationId}}});
    const status = result.args?.value;
    if(result.kind !== 'operation_status' || status?.operation_id !== operationId) throw new Error('Invalid native unlock response.');
    if(status.phase === 'succeeded' && status.result?.kind === 'unlocked') return;
    if(['failed', 'cancelled'].includes(status.phase)) throw new Error('Native profile could not be unlocked.');
    await delay(100);
  }
  throw new Error('Native profile unlock timed out.');
}
