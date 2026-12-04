import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {newRequestId} from '@pulchra/standard-library';
import {joinedDesktop} from './central-desktop-fixture.mjs';

test('an addressed device can publish again after its offer quota expires',async t=>{
  const {owner,review,scopeId}=await joinedDesktop(t);
  const publish=()=>owner.client.prekey.publish({requestId:newRequestId(),scopeId,
    senderIdentity:review.identityId,senderDevice:review.deviceId});
  let accepted=0;
  for(;accepted<257;accepted++){
    try{await publish();}
    catch(error){
      // The local host maps a rejected server offer to a denied request.
      assert.ok([403,429].includes(error.status),String(error));
      break;
    }
  }
  // Enrollment and catalog publication can consume a few slots in this fixture.
  assert.ok(accepted>=250 && accepted<=256,`unexpected quota after ${accepted} fresh offers`);
  await delay(305000);
  assert.ok((await publish()).prekeyId);
  t.diagnostic(`Issued ${accepted} offers, observed denial, then issued a fresh offer after expiration.`);
});
