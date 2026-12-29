import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  activityBlockers,
  activityInputIssue,
  campaignStatus,
  hasCurrentTrial,
  sameSignupSettings,
  signupKeys,
  signupSchema,
  signupValues,
} from '../src/lib/activity-admin';
import {
  activityProposal,
  cleanScope,
  defaultActivityBinding,
  type ActivityProposal,
} from '../src/lib/activity-operations-v2';
import { packDraftBonuses } from '../src/lib/pack-promo';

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

test('registration review ignores unrelated keys and catches every stale signup field', () => {
  const original = signupValues({});
  assert.equal(
    sameSignupSettings(
      { ...original, initial_credits_enabled: '' },
      { unrelated: 'change' }
    ),
    true
  );
  for (const key of signupKeys) {
    assert.equal(
      sameSignupSettings(original, { ...original, [key]: 'changed' }),
      false,
      key
    );
  }
});

test('editing and copying an older pack cannot pick up newly added product defaults', () => {
  const products = ['a', 'b', 'c'].map((id) => ({ id, name: id, credits: 20 }));
  const preset = { a: 10, b: 20, c: 5 };
  assert.deepEqual(packDraftBonuses(products, undefined, preset), {
    a: '10',
    b: '20',
    c: '5',
  });
  assert.deepEqual(packDraftBonuses(products, { a: 7, c: 0 }, preset), {
    a: '7',
    b: '0',
    c: '0',
  });
});

const schedule = {
  start: '2030-01-01T00:00:00.000Z',
  end: '2030-01-05T00:00:00.000Z',
};
test('draft, paused and scheduled trials do not count as active in site settings', () => {
  const now = Date.parse(schedule.start);
  for (const status of ['draft', 'paused', 'ended'])
    assert.equal(hasCurrentTrial([{ ...schedule, status }], now), false);
  const active = { ...schedule, status: 'active' };
  assert.equal(hasCurrentTrial([active], now - 1), false);
  assert.equal(hasCurrentTrial([active], now), true);
  assert.equal(hasCurrentTrial([active], Date.parse(schedule.end)), false);
  assert.equal(
    hasCurrentTrial([{ ...active, end: '' }], Date.parse(schedule.end)),
    true
  );
});
const identity = { id: '00000000-0000-4000-8000-000000000001', revision: 0 };
const reward = {
  ...identity,
  engine: 'once_claim',
  config: {
    ...schedule,
    kind: 'once',
    en: 'Test',
    zh: '测试',
    descriptionEn: '',
    descriptionZh: '',
    image: '',
    offset: 480,
    amount: 8,
    dailyCap: 30,
    totalCap: 100,
    sort: 0,
    expiry: 'days',
    days: 7,
    until: '',
  },
} satisfies ActivityProposal;
test('reward review points to the actual timing or cap error, including open-ended check-ins', () => {
  const check = (
    config: Partial<typeof reward.config> | { expiry: 'fixed'; until: string }
  ) => {
    const proposal = { ...reward, config: { ...reward.config, ...config } };
    assert.equal(activityProposal.safeParse(proposal).success, false);
    return activityInputIssue(proposal);
  };
  assert.equal(check({ start: '' }), 'startRequired');
  assert.equal(check({ end: '' }), 'endRequired');
  assert.equal(check({ end: schedule.start }), 'endAfterStart');
  assert.equal(
    check({ expiry: 'fixed', until: schedule.start }),
    'invalidExpiry'
  );
  assert.equal(check({ dailyCap: 7 }), 'dailyBelowReward');
  assert.equal(check({ totalCap: 7 }), 'totalBelowReward');
  const ongoing = {
    ...reward,
    engine: 'daily_checkin',
    config: { ...reward.config, kind: 'daily', end: '' },
  } satisfies ActivityProposal;
  assert.equal(activityInputIssue(ongoing), undefined);
  assert.equal(activityProposal.safeParse(ongoing).success, true);
  assert.deepEqual(
    activityBlockers(
      { ...reward, config: { ...reward.config, totalCap: 20 } },
      ['budget_insufficient']
    ),
    { activity: ['dailyExceedsTotal'], site: [] }
  );
});

test('trial review separates simultaneous site and campaign limits and uses the saved tool scope', () => {
  const trial = {
    ...identity,
    engine: 'guest_trial',
    config: {
      ...schedule,
      status: 'draft',
      name: 'Test',
      daily: true,
      n: 1,
      ip: 4,
      tools: [' tool ', 'tool', ' ', 'other'],
      models: [],
      specs: [],
      quantity: 1,
      dayCount: 50,
      dayBudget: 4,
      budget: 3,
      maxCost: 5,
      alert: 80,
    },
  } satisfies ActivityProposal;
  const parsed = activityProposal.parse(trial);
  assert.equal(parsed.engine, 'guest_trial');
  assert.deepEqual(parsed.config.tools, cleanScope(trial.config.tools));
  assert.deepEqual(parsed.config.tools, ['tool', 'other']);
  assert.deepEqual(
    activityBlockers(
      trial,
      ['site_paused', 'tool_required', 'budget_insufficient'],
      true
    ),
    {
      site: ['site_paused', 'siteBudgetLow'],
      activity: ['tool_required', 'dailyExceedsTotal', 'trialBudgetLow'],
    }
  );
  assert.deepEqual(activityBlockers(trial, []), { activity: [], site: [] });
});

test('policy selection matches the default evaluated by the server', () => {
  assert.deepEqual(defaultActivityBinding('once_claim'), {
    mode: 'preset',
    preset: 'strict',
  });
  for (const engine of [
    'daily_checkin',
    'once_claim',
    'guest_trial',
  ] as const) {
    assert.deepEqual(defaultActivityBinding(engine, true), {
      mode: 'preset',
      preset: 'standard',
    });
  }
});

test('public pricing only exposes explicitly listed non-post products and display fields', async () => {
  const { listPublicPricing, listPricingProducts } =
    await import('../src/config/pricing');
  const product = listPricingProducts().find((p) => p.kind !== 'guest_post')!;
  const displayed = listPublicPricing([
    { ...product, listed: false },
    { ...product, listed: undefined },
    { ...product, listed: true, kind: 'guest_post' },
    {
      ...product,
      listed: true,
      productId: 'visible',
      purchaseBonus: {
        campaignId: 'private',
        startsAt: '2026-01-01T00:00:00Z',
        endsAt: '2026-02-01T00:00:00Z',
        bonusCredits: 30,
      },
    },
  ]);
  assert.deepEqual(
    displayed.map((p) => p.productId),
    ['visible']
  );
  assert.equal('purchaseBonus' in displayed[0], false);
});

test('activity and publishing permissions require explicit grants for delegated roles', async () => {
  const { matchPermission } = await import('../src/core/auth/rbac');
  for (const permission of [
    'admin.activities.read',
    'admin.activities.write',
    'admin.promotions.publish',
    'admin.promotions.pack.publish',
  ]) {
    assert.equal(
      matchPermission(permission, [
        'admin.*',
        'admin.activities.*',
        'admin.promotions.*',
        'admin.promotions.pack.*',
      ]),
      false
    );
    assert.equal(matchPermission(permission, [permission]), true);
  }
});
