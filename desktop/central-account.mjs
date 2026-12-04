import {readFile} from 'node:fs/promises';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {removeVaultCredentials} from './vault-credentials.mjs';

/** The SDK checks the executable digest before giving the new host its local token. */
export async function startBotHost({binary, config, signal}) {
  const compatibility = new URL('../SDK_COMPATIBILITY.json', import.meta.resolve('@pulchra/standard-library/central/node'));
  const {hostSha256} = JSON.parse(await readFile(compatibility, 'utf8'));
  return startCentralHost({binary, config, sha256: hostSha256, signal});
}

export async function connectBotAccount(client, {username, passphrase, mfaCode = null}, {dataDirectory}={}) {
  let stage='verify-server';
  try {
    await client.server.verify();
    // Verification creates the endpoint's account directory. Older uninstallers
    // could leave a native pointer here after removing all its encrypted files.
    stage='check-vault';
    if(dataDirectory)await removeVaultCredentials(dataDirectory,{orphanedOnly:true});
    stage='account-status';
    const status = await client.account.status();
    if (status.kind === 'enrollment_required') {
      stage='create-account';
      await client.account.create({username, passphrase});
    } else {
      stage='authenticate-account';
      const result = await client.account.authenticate({username, passphrase, mfa_code: mfaCode});
      if (result.kind !== 'authenticated') throw new Error('Bot sign-in requires an MFA code.');
    }
    // Enrollment is idempotent for the host identity. Retry it even when a
    // previous process stopped after creating the local account.
    stage='enroll-identity';
    const identity = await client.server.enroll();
    stage='open-session';
    await client.server.session();
    return identity;
  } catch(error) {
    if(error instanceof Error)error.accountStage=stage;
    throw error;
  }
}

/** Bind an operator's approval to the exact proposal shown during review. */
export async function acceptInstallation(client, {requestId, scopeId, botIdentity, approved}) {
  const proposal = await client.bot.inspect({scopeId, botIdentity});
  for (const key of ['installationId','proposalDigest','permissions','memberContent']) {
    if (proposal[key] !== approved[key]) throw Error('Bot installation proposal changed. Review it again.');
  }
  if (!proposal.active) {
    await client.bot.install({requestId, scopeId, revision:proposal.revision, keyEpoch:proposal.keyEpoch, change:{kind:'accept',
      installationId:approved.installationId, proposalDigest:approved.proposalDigest,
      permissions:approved.permissions, memberContent:approved.memberContent}});
  }
}
