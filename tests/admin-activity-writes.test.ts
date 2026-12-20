import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import postgres from 'postgres';

// With a PostgreSQL schema working copy, opt in to testing the transaction
// mode. The server URL is only used to create a disposable test database.
const directory = await mkdtemp(join(tmpdir(), 'admin-activity-writes-'));
const pgServer = process.env.ACTIVITY_TEST_PG_URL;
const pgDatabase = 'activity_admin_' + crypto.randomUUID().replaceAll('-', '');
const pg = pgServer ? postgres(pgServer, { max: 1 }) : undefined;
const pgUrl = pgServer ? new URL(pgServer) : undefined;
if (pgUrl) pgUrl.pathname = '/' + pgDatabase;
if (pg) await pg`create database ${pg(pgDatabase)}`;
Object.assign(process.env, {
  DATABASE_PROVIDER: pg ? 'postgresql' : 'sqlite',
  DATABASE_URL: pgUrl?.toString() ?? 'file:' + join(directory, 'test.db'),
  DB_SINGLETON_ENABLED: 'true',
  DB_MAX_CONNECTIONS: '5',
  NODE_ENV: 'test',
  VITE_APP_URL: 'http://localhost:3000',
  AUTH_SECRET: 'isolated-admin-activity-writes-fixture',
});
delete process.env.GUEST_IP_HEADER;
delete process.env.TURNSTILE_SECRET_KEY;

let closeAppDb: (() => void | Promise<void>) | undefined;
after(async () => {
  try {
    await closeAppDb?.();
    if (pg) await pg`drop database ${pg(pgDatabase)} with (force)`;
  } finally {
    await pg?.end();
    await rm(directory, { recursive: true, force: true });
  }
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    `--dialect=${process.env.DATABASE_PROVIDER}`,
    `--schema=./src/config/db/schema.${pg ? 'postgres' : 'sqlite'}.ts`,
    '--url=' + process.env.DATABASE_URL,
    '--force',
  ],
  { stdio: 'pipe' }
);
const { db } = await import('../src/core/db');
closeAppDb = () => (pg ? db().$client.end() : db().$client.close());

const {
  promotionCampaign,
  promotionBudget,
  promotionReservation,
  rewardCampaign,
  rewardClaim,
  rewardDailyUsage,
  riskRule,
} = await import('@/config/db/schema');
const { executeAdmin, findOperation, adminErrorResponse } =
  await import('../src/server/admin/execute');
const { adminOpenApi, availableOperations } =
  await import('../src/server/admin/discovery');
const { riskDefaults } = await import('../src/lib/activity-admin');
const { defaults } = await import('../src/lib/guest-policy');
const { dashboard } = await import('../src/modules/rewards/service');
const { packPoolPrefix } = await import('../src/lib/pack-promo');
const actor = { userId: 'fixture-admin', permissions: ['*'] };

async function invoke(name: string, input: unknown) {
  const response = await executeAdmin(findOperation(name), input, actor).catch(
    adminErrorResponse
  );
  const { message, data } = await response.json();
  return { status: response.status, message, data };
}

const start = '2020-01-01T00:00:00Z';
const end = '2099-01-01T00:00:00Z';
const trial = {
  name: 'Visitor campaign',
  status: 'draft',
  start,
  end,
  daily: false,
  n: 10,
  ip: 10,
  tools: [],
  models: [],
  specs: [],
  quantity: 1,
  dayCount: 100,
  dayBudget: 100,
  budget: 100,
  maxCost: 10,
  alert: 80,
};
const reward = {
  kind: 'daily',
  en: 'Check-in',
  zh: '签到',
  descriptionEn: '',
  descriptionZh: '',
  image: '',
  amount: 1,
  dailyCap: 10,
  totalCap: 100,
  start,
  end,
  offset: 480,
  sort: 0,
  expiry: 'forever',
  days: 7,
  until: '',
};
const pack = {
  name: 'Bonus campaign',
  start,
  end,
  cap: 3,
  bonuses: {
    starter_lifetime: 2,
  },
};

async function createGuest() {
  const id = crypto.randomUUID();
  assert.equal(
    (await invoke('guest_campaign', { ...trial, id, revision: 0 })).status,
    200
  );
  return id;
}

async function createReward() {
  const response = await invoke('rewards_create', { config: reward });
  assert.equal(response.status, 200);
  return response.data.id as string;
}

async function expectError(name: string, input: unknown, message: string) {
  assert.deepEqual(await invoke(name, input), {
    status: 409,
    message,
    data: undefined,
  });
}

test('reward dashboard and trend share the Beijing calendar day bounds', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-20T15:30:00.000Z'));
  const fixtures = [
    { id: 'dashboard-prev', amount: 2, claimedAt: '2026-12-19T15:59:59.999Z' },
    { id: 'dashboard-start', amount: 3, claimedAt: '2026-12-19T16:00:00.000Z' },
    { id: 'dashboard-next', amount: 7, claimedAt: '2026-12-20T16:00:00.000Z' },
  ];
  await db()
    .insert(rewardClaim)
    .values(
      fixtures.map((fixture) => ({
        ...fixture,
        campaignId: 'reward-dashboard-fixture',
        userId: fixture.id,
        creditId: fixture.id,
        period: 'once',
        title: 'Reward report fixture',
      }))
    );
  t.after(async () => {
    await db()
      .delete(rewardClaim)
      .where(
        inArray(
          rewardClaim.id,
          fixtures.map(({ id }) => id)
        )
      );
  });

  const result = await dashboard();
  assert.equal(result.todayPeople, 1);
  assert.equal(result.todayIssued, 3);
  assert.deepEqual(result.trend.slice(-2), [
    { day: '2026-12-19', credits: 2 },
    { day: '2026-12-20', credits: 3 },
  ]);
});

test('activity risk reports independent credentials and safely edits real guest and reward links', async () => {
  const guestId = await createGuest();
  const rewardId = await createReward();
  const refs = ['guest:' + guestId, 'reward:' + rewardId];
  const oldGuest = 'legacy-guest';
  const oldReward = 'legacy-reward';
  const malformed = crypto.randomUUID();
  const archived = crypto.randomUUID();
  await db()
    .insert(promotionCampaign)
    .values([
      { id: oldGuest, revision: 1, data: JSON.stringify(trial) },
      { id: malformed, revision: 1, data: '{' },
      {
        id: archived,
        revision: 1,
        data: JSON.stringify({ ...trial, status: 'ended' }),
      },
    ]);
  await db().insert(rewardCampaign).values({
    id: oldReward,
    revision: 1,
    status: 'draft',
    issued: 0,
    config: '{',
  });
  const report = async () => (await invoke('activity_risk_read', {})).data;
  const write = (input: unknown) => invoke('activity_risk_write', input);
  const initial = await report();
  assert.equal(initial.policy.revision, 0);
  assert.deepEqual(initial.ready, {
    network: false,
    verification: false,
    siteKey: false,
    turnstileSecret: false,
  });
  assert.deepEqual(
    initial.applicable.map((activity: { ref: string }) => activity.ref).sort(),
    [...refs, 'guest:' + archived].sort()
  );
  process.env.GUEST_IP_HEADER = 'x-real-ip';
  process.env.TURNSTILE_SECRET_KEY = 'isolated-fixture-secret';
  await db()
    .insert(riskRule)
    .values({
      id: 'site',
      revision: 1,
      data: JSON.stringify({ ...defaults, siteKey: '  ' }),
    });
  assert.deepEqual((await report()).ready, {
    network: true,
    verification: false,
    siteKey: false,
    turnstileSecret: true,
  });
  await db()
    .update(riskRule)
    .set({ data: JSON.stringify({ ...defaults, siteKey: 'test-site-key' }) })
    .where(eq(riskRule.id, 'site'));
  assert.deepEqual((await report()).ready, {
    network: true,
    verification: true,
    siteKey: true,
    turnstileSecret: true,
  });
  delete process.env.TURNSTILE_SECRET_KEY;
  assert.deepEqual((await report()).ready, {
    network: true,
    verification: false,
    siteKey: true,
    turnstileSecret: false,
  });

  const input = { ...riskDefaults, revision: 0, enabled: true, refs };
  assert.equal(
    (await write({ ...input, refs: ['guest:' + oldGuest] })).status,
    400
  );
  for (const ref of [
    'guest:' + archived,
    'guest:' + malformed,
    'reward:' + guestId,
  ])
    await expectError(
      'activity_risk_write',
      { ...input, refs: [ref] },
      'activity_risk_scope'
    );
  const create = await Promise.all([write(input), write(input)]);
  assert.deepEqual(create.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    create.find((r) => r.status === 409)?.message,
    'activity_risk_conflict'
  );
  assert.deepEqual((await report()).policy, { ...input, revision: 1 });
  assert.equal(
    (await invoke('rewards_end', { id: rewardId, revision: 1 })).status,
    200
  );
  const edit = await write({ ...input, revision: 1, device: 8 });
  assert.equal(edit.status, 200, 'an existing archived scope can be preserved');
  assert.equal(
    (await write({ ...input, revision: 2, device: 9, refs: [refs[0]] })).status,
    200
  );
  const guests = Array.from({ length: 49 }, () => ({
    id: crypto.randomUUID(),
    revision: 1,
    data: JSON.stringify(trial),
  }));
  await db().insert(promotionCampaign).values(guests);
  const maxRefs = [refs[0], ...guests.map(({ id }) => 'guest:' + id)];
  assert.equal(
    (await write({ ...input, revision: 3, refs: maxRefs })).status,
    200
  );
  assert.deepEqual((await report()).policy.refs, maxRefs);
  assert.equal(
    (await write({ ...input, revision: 4, enabled: false, refs: [] })).status,
    200
  );
  assert.deepEqual((await report()).policy.refs, []);
});

test('pack drafts can be edited and removed without leaving budget rows', async () => {
  const { getPackPromos } = await import('../src/modules/payment/pack-promos');
  const command = (input: unknown) => invoke('pack_promos_write', input);
  const create = await command({ action: 'create', revision: 0, promo: pack });
  const { id } = create.data.items[0];
  assert.equal(create.status, 200);
  const pool = eq(promotionBudget.id, packPoolPrefix + id);
  const revised = {
    ...pack,
    name: 'Edited',
    cap: 5,
    end: '2098-01-01T00:00:00Z',
  };
  const update = { action: 'update', revision: 1, id, promo: revised };
  const edits = await Promise.all([command(update), command(update)]);
  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    edits.find((r) => r.status === 409)?.message,
    'pack_promo_stale'
  );
  assert.deepEqual(edits.find((r) => r.status === 200)?.data.items[0], {
    ...revised,
    id,
    revision: 2,
    status: 'draft',
    spent: 0,
    held: 0,
  });
  const remove = { action: 'delete', revision: 2, id };
  for (const occupied of [
    { held: 1, spent: 0 },
    { held: 0, spent: 1 },
  ]) {
    await db().update(promotionBudget).set(occupied).where(pool);
    await expectError('pack_promos_write', remove, 'pack_promo_budget_in_use');
    assert.equal((await getPackPromos()).revision, 2);
  }
  await db().update(promotionBudget).set({ held: 0, spent: 0 }).where(pool);
  const deletes = await Promise.all([command(remove), command(remove)]);
  assert.deepEqual(deletes.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    deletes.find((r) => r.status === 409)?.message,
    'pack_promo_stale'
  );
  assert.deepEqual(await db().select().from(promotionBudget).where(pool), []);
  const { revision, items } = await getPackPromos();
  assert.deepEqual({ revision, items }, { revision: 3, items: [] });
  await expectError(
    'pack_promos_write',
    { ...remove, revision: 3 },
    'pack_promo_not_found'
  );

  const response = await command({
    action: 'create',
    revision: 3,
    promo: { ...pack, start: '2090-01-01T00:00:00Z' },
  });
  const active = response.data.items[0].id;
  assert.equal(
    (await command({ action: 'publish', id: active, revision: 4 })).status,
    200
  );
  await expectError(
    'pack_promos_write',
    { action: 'delete', id: active, revision: 5 },
    'pack_promo_invalid_transition'
  );
  await expectError(
    'pack_promos_write',
    { action: 'update', id: active, revision: 5, promo: revised },
    'pack_promo_invalid_transition'
  );
});

test('reward deletion checks the current revision, history, draft status and risk links', async () => {
  const id = await createReward();
  const reference = { id, revision: 1 };
  const dailyId = id + ':2026-12-20';
  const daily = eq(rewardDailyUsage.id, dailyId);
  await db().insert(rewardDailyUsage).values({
    id: dailyId,
    campaignId: id,
    day: '2026-12-20',
    issued: 0,
    claims: 1,
  });
  await expectError('rewards_delete', reference, 'reward_locked');
  await db().update(rewardDailyUsage).set({ claims: 0 }).where(daily);
  const claimId = crypto.randomUUID();
  await db().insert(rewardClaim).values({
    id: claimId,
    campaignId: id,
    userId: 'fixture',
    period: 'once',
    amount: 1,
    creditId: claimId,
    claimedAt: start,
    title: 'History',
  });
  await expectError('rewards_delete', reference, 'reward_locked');
  await db().delete(rewardClaim).where(eq(rewardClaim.id, claimId));
  await db()
    .update(rewardCampaign)
    .set({ issued: 1 })
    .where(eq(rewardCampaign.id, id));
  await expectError('rewards_delete', reference, 'reward_locked');
  await db()
    .update(rewardCampaign)
    .set({ issued: 0 })
    .where(eq(rewardCampaign.id, id));
  await expectError('rewards_delete', { id, revision: 2 }, 'reward_conflict');
  const risk = (await invoke('activity_risk_read', {})).data.policy;
  assert.equal(
    (await invoke('activity_risk_write', { ...risk, refs: ['reward:' + id] }))
      .status,
    200
  );
  await expectError('rewards_delete', reference, 'reward_locked');
  assert.equal(
    (
      await invoke('activity_risk_write', {
        ...risk,
        revision: risk.revision + 1,
      })
    ).status,
    200
  );
  const outcomes = await Promise.all([
    invoke('rewards_delete', reference),
    invoke('rewards_delete', reference),
  ]);
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    outcomes.find((r) => r.status === 409)?.message,
    'reward_conflict'
  );
  assert.deepEqual(
    await db().select().from(rewardCampaign).where(eq(rewardCampaign.id, id)),
    []
  );
  assert.deepEqual(await db().select().from(rewardDailyUsage).where(daily), []);

  const active = await createReward();
  assert.equal(
    (await invoke('rewards_publish', { id: active, revision: 1 })).status,
    200
  );
  await expectError(
    'rewards_delete',
    { id: active, revision: 2 },
    'reward_not_draft'
  );
  await expectError(
    'rewards_publish',
    { id: active, revision: 2 },
    'reward_closed'
  );
  const edit = {
    id: active,
    revision: 2,
    config: { ...reward, start: '2021-01-01T00:00:00Z' },
  };
  await expectError('rewards_update', edit, 'reward_locked');
  await db()
    .update(rewardCampaign)
    .set({ issued: 2 })
    .where(eq(rewardCampaign.id, active));
  await expectError(
    'rewards_update',
    { ...edit, config: { ...reward, totalCap: 1 } },
    'reward_limit_below_used'
  );
});

test('visitor deletion respects reservations, aggregate and daily pools, and live risk links', async () => {
  const id = await createGuest();
  const reference = { id, revision: '1' };
  const reservationId = crypto.randomUUID();
  await db().insert(promotionReservation).values({
    id: reservationId,
    campaign: id,
    owner: 'fixture',
    state: 'failed',
    data: '{}',
    created: start,
    cost: 0,
  });
  await expectError(
    'guest_campaign_delete',
    reference,
    'guest_campaign_in_use'
  );
  await db()
    .delete(promotionReservation)
    .where(eq(promotionReservation.id, reservationId));
  for (const pool of [
    { id, held: 1, spent: 0 },
    { id: id + ':2026-12-20', held: 0, spent: 1 },
  ]) {
    await db().insert(promotionBudget).values(pool);
    await expectError(
      'guest_campaign_delete',
      reference,
      'guest_campaign_in_use'
    );
    await db()
      .update(promotionBudget)
      .set({ held: 0, spent: 0 })
      .where(eq(promotionBudget.id, pool.id));
  }
  const current = (await invoke('activity_risk_read', {})).data.policy;
  assert.equal(
    (await invoke('activity_risk_write', { ...current, refs: ['guest:' + id] }))
      .status,
    200
  );
  await expectError(
    'guest_campaign_delete',
    reference,
    'guest_campaign_risk_linked'
  );
  const revision = current.revision + 1;
  assert.equal(
    (await invoke('activity_risk_write', { ...current, revision })).status,
    200
  );
  const results = await Promise.all([
    invoke('guest_campaign_delete', reference),
    invoke('guest_campaign_delete', reference),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    results.find((r) => r.status === 409)?.message,
    'guest_campaign_conflict'
  );
  assert.deepEqual(
    await db()
      .select()
      .from(promotionCampaign)
      .where(eq(promotionCampaign.id, id)),
    []
  );

  const active = await createGuest();
  assert.equal(
    (
      await invoke('guest_campaign', {
        ...trial,
        status: 'active',
        id: active,
        revision: 1,
      })
    ).status,
    200
  );
  await expectError(
    'guest_campaign_delete',
    { id: active, revision: 2 },
    'guest_campaign_not_draft'
  );
});

test('a risk-link write racing a guest or reward deletion cannot leave dangling scopes', async () => {
  for (const [kind, remove, create] of [
    ['guest', 'guest_campaign_delete', createGuest],
    ['reward', 'rewards_delete', createReward],
  ] as const) {
    const id = await create();
    const ref = kind + ':' + id;
    const before = (await invoke('activity_risk_read', {})).data.policy;
    const [write, deleted] = await Promise.all([
      invoke('activity_risk_write', { ...before, refs: [ref] }),
      invoke(remove, { id, revision: 1 }),
    ]);
    assert.deepEqual([write.status, deleted.status].sort(), [200, 409]);
    const report = (await invoke('activity_risk_read', {})).data;
    assert.equal(report.policy.refs.includes(ref), write.status === 200);
    assert.equal(
      report.applicable.some((scope: { ref: string }) => scope.ref === ref),
      deleted.status !== 200
    );
  }
});

test('admin discovery and execution reuse the documented permissions and input schemas', async () => {
  const id = crypto.randomUUID();
  const scoped = (permission: string) => ({
    ...actor,
    permissions: [permission],
  });
  for (const [name, permission, method, path] of [
    [
      'guest_campaign_delete',
      'admin.promotions.write',
      'DELETE',
      '/api/admin/guest',
    ],
    [
      'rewards_delete',
      'admin.rewards.end',
      'POST',
      '/api/admin/rewards/delete',
    ],
  ] as const) {
    const operation = findOperation(name);
    assert.deepEqual(
      [
        operation.permission,
        operation.method,
        operation.path,
        operation.readOnly,
      ],
      [permission, method, path, false]
    );
    assert(
      availableOperations(scoped(permission)).some((op) => op.name === name)
    );
    assert(
      !availableOperations(scoped('admin.promotions.read')).some(
        (op) => op.name === name
      )
    );
    await assert.rejects(
      executeAdmin(
        operation,
        { id, revision: 1 },
        scoped('admin.rewards.update')
      ),
      /Forbidden/
    );
    assert(!operation.schema.safeParse({ id, revision: 0 }).success);
  }
  assert.deepEqual(
    findOperation('guest_campaign_delete').schema.parse({ id, revision: '1' }),
    { id, revision: 1 }
  );
  assert(
    !findOperation('rewards_delete').schema.safeParse({ id, revision: '1' })
      .success
  );
  const paths = adminOpenApi(actor).paths;
  assert(paths['/api/admin/guest'].delete);
  assert(paths['/api/admin/rewards/delete'].post);
});
