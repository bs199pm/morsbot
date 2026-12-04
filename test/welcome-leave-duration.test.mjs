import assert from 'node:assert/strict';
import test from 'node:test';
import {membershipDuration} from '../.build/modules/welcome-leave/duration.js';

test('membership duration includes calendar years and months through individual seconds', () => {
  const cases = [
    ['2024-01-01T00:00:00Z','2026-04-05T06:07:08Z','2 years, 3 months, 4 days, 6 hours, 7 minutes and 8 seconds'],
    ['2024-01-01T00:00:00Z','2025-02-02T01:01:01Z','1 year, 1 month, 1 day, 1 hour, 1 minute and 1 second'],
    ['2024-01-31T12:00:00Z','2024-02-29T12:00:00Z','1 month'],
    ['2024-02-29T12:00:00Z','2025-02-28T12:00:00Z','1 year'],
    ['2024-01-31T12:00:00Z','2024-02-29T11:59:59Z','28 days, 23 hours, 59 minutes and 59 seconds'],
    ['2026-09-01T00:00:00Z','2026-09-01T00:00:59Z','59 seconds'],
    ['2026-09-01T00:00:00Z','2026-09-01T00:01:01Z','1 minute and 1 second'],
    ['2026-09-01T00:00:00Z','2026-09-01T00:00:00.999Z','0 seconds'],
  ];
  for(const [start,end,expected] of cases) assert.equal(membershipDuration(Date.parse(start),Date.parse(end)),expected);
  for(const start of [null,0,NaN,Infinity,Date.UTC(2027,0,1)]) assert.equal(membershipDuration(start,Date.UTC(2026,0,1)),'');
});
