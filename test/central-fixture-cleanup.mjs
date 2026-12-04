import assert from 'node:assert/strict';
import {startBotHost} from '../desktop/central-account.mjs';

export async function removeFixtureAccount(client,credentials){
  if((await client.account.status()).kind==='enrollment_required')return;
  try { await client.account.remove(); }
  catch(error){
    if(error.status!==403)throw error;
    await client.account.unlock({passphrase:credentials.passphrase});
    await client.account.remove();
  }
  assert.equal((await client.account.status()).kind,'enrollment_required');
}

export async function removeStoppedFixtureAccount(config,credentials){
  const host=await startBotHost({config,binary:process.env.PULCHRA_V2_BINARY});
  try { await removeFixtureAccount(host.client,credentials); }
  finally { await host.stop(); }
}
