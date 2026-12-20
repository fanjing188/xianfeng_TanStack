import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  campaignStatus,
  signupSchema,
  signupValues,
} from '../src/lib/activity-admin';

test('activity statuses respect schedule, terminal actions and quota precedence', () => {
  const row = {
    status: 'active',
    start: new Date(100).toISOString(),
    end: new Date(200).toISOString(),
  };
  assert.equal(campaignStatus(row, 99, false, false), 'scheduled');
  assert.equal(campaignStatus(row, 100, false, false), 'active');
  assert.equal(campaignStatus(row, 110, false, true), 'day');
  assert.equal(campaignStatus(row, 110, true, true), 'cap');
  assert.equal(
    campaignStatus({ ...row, status: 'paused' }, 110, true, true),
    'paused'
  );
  assert.equal(campaignStatus(row, 200, false, false), 'ended');
});
test('signup editor sends award settings and the UTC schedule pair', () => {
  const v = signupValues({
    initial_credits_enabled: 'true',
    initial_credits_amount: '5',
    other: 'ignored',
  });
  assert.equal(Object.keys(v).length, 6);
  assert.equal(v.initial_credits_start, '');
  assert.equal(v.initial_credits_end, '');
  assert.equal(signupSchema.parse(v).initial_credits_valid_days, '0');
  for (const amount of ['0', '-1', '1.5', '1e3'])
    assert.ok(
      !signupSchema.safeParse({ ...v, initial_credits_amount: amount }).success
    );
});
