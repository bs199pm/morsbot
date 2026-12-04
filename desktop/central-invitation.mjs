import {newRequestId, resolveCentralInvite, permissionMask} from '@pulchra/standard-library/browser';
import {requestedPermissions} from './bot-permissions.mjs';
import {acceptInstallation} from './central-account.mjs';

export const installationPermissions = Number(permissionMask(requestedPermissions));

// The caller retains requestId across retries. The local host owns the invitation secrets.
export async function requestBotAdmission(client, uri, requestId) {
  const invite = await resolveCentralInvite(client,uri.trim());
  const {scopeId, serverUrl, networkId, token, previewCapability} = invite;
  const preview = await client.invite.inspect(invite);
  if (preview.scopeId !== scopeId) throw Error('Community invitation does not match its preview.');
  const receipt = await client.invite.change({requestId, scopeId, revision:0,
    change:{kind:'redeem', serverUrl, networkId, token, previewCapability, botPermissions:installationPermissions}});
  if (receipt.scopeId !== scopeId || receipt.status !== 'pending_approval') {
    throw Error('Expected a community permission review for Morsbot.');
  }
  return {scopeId, requestId, status:receipt.status};
}

export async function consentToRequestedPermissions(client, scopeId, botIdentity, requestId) {
  const approved = await client.bot.inspect({scopeId, botIdentity});
  if (approved.permissions !== installationPermissions || approved.memberContent !== true) {
    throw Error('Installation differs from the permissions Morsbot requested.');
  }
  await acceptInstallation(client, {scopeId, botIdentity, requestId, approved});
  return approved.installationId;
}

// A joining identity cannot subscribe to a community before admission. Stop checking
// the outstanding request as soon as the host receives its first encrypted key.
export async function checkBotAdmission(client, request, identity, signal) {
  signal.throwIfAborted();
  if (!request.consented) {
    try {
      await consentToRequestedPermissions(client, request.scopeId, identity, request.consentId ??= newRequestId());
      request.consented=true;
    } catch(error) { if(error.status!==403) throw error; }
  }
  const state=await client.invite.refresh(request.requestId,{signal});
  if(state.status==='rejected'||state.status==='withdrawn')return 'rejected';
  return request.consented && state.keyStatus==='ready' ? 'active' : 'pending';
}
