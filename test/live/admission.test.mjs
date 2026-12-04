import test from 'node:test';
import {permissionMask} from '@pulchra/standard-library/commands';
import production from '../../bot.mjs';
import {createFixture} from './fixture.mjs';

test('production bot admission completes before commands start', {timeout:120000}, async t => {
  await createFixture(t, {includeUser:false, botPermissions:permissionMask(production.requestedPermissions)});
});
