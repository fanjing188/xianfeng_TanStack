import assert from 'node:assert/strict';
import { test } from 'node:test';

import { matchPermission } from '@/core/auth/rbac';
import { open, windowFor } from '@/modules/rewards/policy';
import { rewardConfig } from '@/lib/rewards';

const c = rewardConfig.parse({
  kind: 'daily',
  en: 'Daily',
  zh: '每日',
  descriptionEn: '',
  descriptionZh: '',
  image: '',
  start: '2026-01-01T00:00:00Z',
  end: '2027-01-01T00:00:00Z',
  offset: 480,
  amount: 3,
  dailyCap: 3,
  totalCap: 90,
  sort: 0,
  expiry: 'today',
  days: 7,
  until: '',
});
test('period changes only for daily claims; end excluded', () => {
  const midnight = Date.parse('2026-12-17T16:00:00Z');
  assert.equal(windowFor(c, midnight - 1).period, '2026-12-17');
  assert.equal(windowFor(c, midnight).period, '2026-12-18');
  assert.equal(Date.parse(windowFor(c, midnight - 1).expiresAt!), midnight);
  for (const n of [midnight - 1, midnight])
    assert.equal(windowFor({ ...c, kind: 'once' }, n).period, 'once');
  assert.equal(open(c, Date.parse(c.start)), true);
  assert.equal(open(c, Date.parse(c.end)), false);
  assert.equal(
    windowFor({ ...c, expiry: 'forever' }, midnight).expiresAt,
    null
  );
  assert.equal(
    windowFor({ ...c, expiry: 'days' }, midnight).expiresAt,
    '2026-12-24T16:00:00.000Z'
  );
  assert.equal(
    windowFor({ ...c, expiry: 'fixed', until: c.end }, midnight).expiresAt,
    '2027-01-01T00:00:00.000Z'
  );
});
test('reject invalid amounts, expiry and remote images', () => {
  for (const input of [
    { amount: 0 },
    { dailyCap: 2 },
    { totalCap: 2 },
    { amount: 1.5 },
    { expiry: 'fixed', until: c.start },
    { image: '//external.test/image.jpg' },
    { image: '/secret/../test.jpg' },
  ])
    assert.equal(rewardConfig.safeParse({ ...c, ...input }).success, false);
});
test('campaign changes require dedicated permissions', () => {
  for (const action of ['create', 'update', 'publish', 'pause', 'end']) {
    const permission = 'admin.rewards.' + action;
    assert.equal(
      matchPermission(permission, [
        'admin.*',
        'admin.rewards.*',
        'admin.credits.write',
      ]),
      false
    );
    assert.equal(matchPermission(permission, [permission]), true);
  }
});
