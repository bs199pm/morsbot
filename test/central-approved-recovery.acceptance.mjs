import test from 'node:test';
import {joinedDesktop} from './central-desktop-fixture.mjs';

test('an approved bot finishes admission after restart with the owner host offline', {timeout:480000}, async t=>{
  await joinedDesktop(t,{resumeApproved:true,deliveryDelayMs:Number(process.env.PULCHRA_ADMISSION_DELAY_MS??0)});
});
