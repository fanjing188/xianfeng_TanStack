import assert from 'node:assert/strict';
import test from 'node:test';

import { activityTiming, signupTiming } from '../src/lib/activity-expiry';

const now = Date.parse('2030-01-03T12:00:00.000Z');
const hour = 3_600_000;
const at = (hours: number) => new Date(now + hours * hour).toISOString();

test('expiry warnings and archive use inclusive UTC boundaries', () => {
  const check = (hours: number) => activityTiming('active', at(hours), now);
  assert.deepEqual(check(72 + 1 / hour), { archived: false, warning: null });
  assert.deepEqual(check(72), { archived: false, warning: 72 });
  assert.deepEqual(check(24 + 1 / hour), { archived: false, warning: 72 });
  assert.deepEqual(check(24), { archived: false, warning: 24 });
  assert.deepEqual(check(0), { archived: true, warning: null });
});

test('manual end, paused campaigns, and missing dates are handled separately', () => {
  assert.deepEqual(activityTiming('ended', at(100), now), {
    archived: true,
    warning: null,
  });
  assert.deepEqual(activityTiming('paused', at(13), now), {
    archived: false,
    warning: 24,
  });
  assert.deepEqual(activityTiming('draft', at(13), now), {
    archived: false,
    warning: null,
  });
  assert.deepEqual(activityTiming('disabled', '', now), {
    archived: false,
    warning: null,
  });
  assert.deepEqual(activityTiming('draft', at(-1), now), {
    archived: true,
    warning: null,
  });
  assert.deepEqual(activityTiming('active', '2030-01-04T12:00', now), {
    archived: false,
    warning: null,
  });
});

test('signup time windows never enable a disabled bonus', () => {
  const config = {
    initial_credits_amount: '1',
    initial_credits_start: at(2),
    initial_credits_end: at(15),
  };
  const check = (enabled: string, time: number) =>
    signupTiming({ ...config, initial_credits_enabled: enabled }, time);
  assert.equal(check('false', now).state, 'disabled');
  assert.equal(check('false', now + 3 * hour).warning, null);
  assert.equal(check('true', now).state, 'scheduled');
  assert.equal(check('true', now + 2 * hour).state, 'enabled');
  assert.deepEqual(check('true', now + 15 * hour), {
    start: at(2),
    end: at(15),
    state: 'ended',
    archived: true,
    warning: null,
  });
  assert.equal(
    signupTiming(
      { initial_credits_enabled: 'true', initial_credits_amount: '1' },
      now
    ).state,
    'enabled'
  );
  assert.equal(
    signupTiming(
      {
        ...config,
        initial_credits_enabled: 'true',
        initial_credits_amount: '0',
      },
      now
    ).state,
    'disabled'
  );
  assert.equal(
    signupTiming(
      { ...config, initial_credits_enabled: 'true', initial_credits_end: '' },
      now
    ).state,
    'disabled'
  );
});
