import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';

import type { CreatableActivityEngineKey } from '../src/config/activity-engines';
import type {
  ActivityTypeRecord,
  ActivityTypesReport,
} from '../src/lib/activity-types';

// With a PostgreSQL schema working copy, opt in to testing the transaction
// mode. The server URL is only used to create a disposable test database.
const directory = await mkdtemp(join(tmpdir(), 'activity-types-'));
const pgServer = process.env.ACTIVITY_TEST_PG_URL;
const pgDatabase = 'activity_types_' + crypto.randomUUID().replaceAll('-', '');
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
  AUTH_SECRET: 'isolated-activity-types-fixture',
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

const schema = await import('@/config/db/schema');
const { executeAdmin, findOperation, adminErrorResponse } =
  await import('../src/server/admin/execute');
const { availableOperations } = await import('../src/server/admin/discovery');
const { createAgent, createAgentKey } =
  await import('../src/modules/admin-access/service');
const { Route: activityTypesRoute } =
  await import('../src/routes/api/admin/activity-types');
const { Route: riskRoute } =
  await import('../src/routes/api/admin/activity-risk/index');
const { Route: publicRewardsRoute } = await import('../src/routes/api/rewards');
const actor = { userId: 'fixture-activity-types', permissions: ['*'] };

type RouteHandler = (context: { request: Request }) => Promise<Response>;
function routeHandler(
  route:
    | typeof activityTypesRoute
    | typeof riskRoute
    | typeof publicRewardsRoute,
  method: 'GET' | 'POST'
) {
  return (
    route.options.server?.handlers as unknown as Record<
      'GET' | 'POST',
      RouteHandler
    >
  )[method];
}

async function invoke(name: string, input: unknown, caller = actor) {
  const response = await executeAdmin(findOperation(name), input, caller).catch(
    adminErrorResponse
  );
  return {
    status: response.status,
    cache: response.headers.get('Cache-Control'),
    ...(await response.json()),
  };
}

const typeFields = (engine: CreatableActivityEngineKey, slug: string) => ({
  engine,
  slug,
  nameZh: '自定义类型',
  nameEn: 'Custom type',
  descriptionZh: '仅运营可见',
  descriptionEn: 'Internal type metadata',
  defaultRiskLink: false,
  status: 'active',
});
async function report(): Promise<ActivityTypesReport> {
  const result = await invoke('activity_types_read', {});
  assert.equal(result.status, 200);
  assert.equal(result.cache, 'private, no-store');
  return result.data;
}
async function command(input: Record<string, unknown>, caller = actor) {
  return invoke(
    'activity_types_write',
    { revision: (await report()).revision, ...input },
    caller
  );
}
async function createType(
  engine: CreatableActivityEngineKey,
  slug: string,
  extra?: Record<string, unknown>
): Promise<ActivityTypeRecord> {
  const result = await command({
    action: 'create',
    type: { ...typeFields(engine, slug), ...extra },
  });
  assert.equal(result.status, 200, result.message);
  const item = (result.data as ActivityTypesReport).items.find(
    (item) => item.slug === slug
  );
  assert.ok(item);
  return item;
}
function expectConflict(
  result: { status: number; message: string },
  message: string
) {
  assert.equal(result.status, 409);
  assert.equal(result.message, message);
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
  descriptionEn: 'Public campaign description',
  descriptionZh: '公开活动说明',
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
const guestId = crypto.randomUUID();
const saveGuest = (id: string, revision: number, extra = {}) =>
  invoke('guest_campaign', { ...trial, id, revision, ...extra });
const saveReward = (extra = {}) =>
  invoke('rewards_create', { config: { ...reward, ...extra } });
async function packWrite(action: string, input: object) {
  const { data } = await invoke('pack_promos_read', {});
  return invoke('pack_promos_write', {
    revision: data.revision,
    action,
    ...input,
  });
}

test('built-ins are immutable and custom commands validate fields, defaults, slugs and revisions', async () => {
  const initial = await report();
  assert.equal(initial.revision, 0);
  assert.deepEqual(
    initial.items.map(({ id, slug, defaultRiskLink, builtin }) => [
      id,
      slug,
      defaultRiskLink,
      builtin,
    ]),
    [
      ['builtin:guest_trial', 'guest-trial', false, true],
      ['builtin:daily_checkin', 'daily-checkin', false, true],
      ['builtin:once_claim', 'once-claim', false, true],
      ['builtin:pack_bonus', 'pack-bonus', false, true],
      ['builtin:signup_bonus', 'signup-bonus', false, true],
    ]
  );
  for (const action of ['delete', 'update', 'set_status'])
    expectConflict(
      await command({ action, id: 'builtin:pack_bonus' }),
      'activity_type_builtin'
    );
  const added = await createType('guest_trial', 'seasonal-trial', {
    defaults: { budget: 2 },
    defaultRiskLink: true,
    status: undefined,
  });
  assert.equal(added.status, 'active');
  assert.equal(added.builtin, false);
  assert.equal(added.riskCapable, true);
  assert.equal(added.createdAt, added.updatedAt);
  assert.ok(added.createdAt?.endsWith('Z'));
  for (const slug of ['guest-trial', added.slug])
    expectConflict(
      await command({ action: 'create', type: typeFields('pack_bonus', slug) }),
      'activity_type_slug_taken'
    );
  expectConflict(
    await command({
      action: 'create',
      type: { ...typeFields('pack_bonus', 'risk-pack'), defaultRiskLink: true },
    }),
    'activity_type_risk_unsupported'
  );
  expectConflict(
    await command({
      action: 'create',
      revision: 0,
      type: typeFields('once_claim', 'stale'),
    }),
    'activity_type_conflict'
  );
  for (const extra of [
    { defaults: { extra: 2 } },
    { defaults: { image: '//offsite.example/p.png' } },
    { defaults: { descriptionEn: '<script>' } },
    { descriptionZh: '<img src=x>' },
  ])
    assert.equal(
      (
        await command({
          action: 'create',
          type: { ...typeFields('daily_checkin', 'bad-default'), ...extra },
        })
      ).status,
      400
    );
  for (const type of [{ engine: 'daily_checkin' }, { defaults: { amount: 1 } }])
    assert.equal(
      (await command({ action: 'update', id: added.id, type })).status,
      400
    );
  const changed = await command({
    action: 'update',
    id: added.id,
    type: { nameZh: '新名称', defaults: { quantity: 2 } },
  });
  assert.equal(changed.status, 200);
  const edited = (changed.data as ActivityTypesReport).items.find(
    ({ id }) => id === added.id
  );
  assert.equal(edited?.createdAt, added.createdAt);
  assert.equal(edited?.nameZh, '新名称');
  assert.deepEqual(edited?.defaults, { quantity: 2 });
  assert.equal(
    (await command({ action: 'set_status', id: added.id, status: 'disabled' }))
      .status,
    200
  );
  assert.equal((await command({ action: 'delete', id: added.id })).status, 200);
  expectConflict(
    await command({ action: 'delete', id: added.id }),
    'activity_type_not_found'
  );
});

test('activity types require scoped read and engine-specific write permissions', async () => {
  const withPermissions = (...permissions: string[]) => ({
    ...actor,
    permissions: ['admin.access', ...permissions],
  });
  const guest = withPermissions('admin.guest.read', 'admin.promotions.write');
  const rewardViewer = withPermissions('admin.rewards.read');
  assert.equal(
    (await invoke('activity_types_read', {}, withPermissions())).status,
    403
  );
  assert.equal(
    (
      await invoke(
        'activity_types_read',
        {},
        { ...actor, permissions: ['admin.guest.read'] }
      )
    ).status,
    403
  );
  assert.deepEqual(
    availableOperations(withPermissions()).filter(({ name }) =>
      name.startsWith('activity_types_')
    ),
    []
  );
  const view = await invoke('activity_types_read', {}, guest);
  assert.deepEqual(
    view.data.items.map((type: ActivityTypeRecord) => type.engine),
    ['guest_trial']
  );
  const risk = await invoke(
    'activity_types_read',
    {},
    withPermissions('admin.activity-risk.read')
  );
  assert.deepEqual(
    risk.data.items.map((type: ActivityTypeRecord) => type.engine),
    ['guest_trial', 'daily_checkin', 'once_claim']
  );
  for (const [engine, caller] of [
    ['pack_bonus', guest],
    ['daily_checkin', guest],
    ['once_claim', rewardViewer],
    ['pack_bonus', withPermissions('admin.promotions.pack.write')],
    [
      'pack_bonus',
      withPermissions('admin.promotions.read', 'admin.promotions.*'),
    ],
  ] as const)
    assert.equal(
      (
        await command(
          { action: 'create', type: typeFields(engine, 'forbidden') },
          caller
        )
      ).status,
      403
    );
  const result = await command(
    { action: 'create', type: typeFields('daily_checkin', 'reward-editor') },
    withPermissions('admin.rewards.update', 'admin.rewards.read')
  );
  assert.equal(result.status, 200);
  const item = (result.data as ActivityTypesReport).items.find(
    ({ slug }) => slug === 'reward-editor'
  )!;
  for (const fields of [
    { action: 'delete', id: item.id },
    { action: 'set_status', id: item.id, status: 'disabled' },
    { action: 'update', id: item.id, type: { nameEn: 'Cross-engine change' } },
  ])
    assert.equal((await command(fields, guest)).status, 403);
  assert.equal(
    (
      await command(
        { action: 'create', type: typeFields('pack_bonus', 'operator-pack') },
        withPermissions('admin.promotions.pack.write', 'admin.promotions.read')
      )
    ).status,
    200
  );
});

test('three campaign stores enforce engine and disabled-type rules and prevent deletion for every reference', async () => {
  const visitor = await createType('guest_trial', 'trial-bound');
  const daily = await createType('daily_checkin', 'daily-bound');
  const bonus = await createType('pack_bonus', 'pack-bound');
  expectConflict(
    await saveGuest(guestId, 0, { typeId: daily.id }),
    'activity_type_engine_mismatch'
  );
  expectConflict(
    await saveReward({ typeId: 'builtin:guest_trial' }),
    'activity_type_engine_mismatch'
  );
  expectConflict(
    await packWrite('create', {
      promo: { ...pack, typeId: crypto.randomUUID() },
    }),
    'activity_type_not_found'
  );
  assert.equal(
    (await saveGuest(guestId, 0, { typeId: visitor.id })).status,
    200
  );
  const createdReward = await saveReward({ typeId: daily.id });
  assert.equal(createdReward.status, 200);
  const rewardId = createdReward.data.id;
  const createdPack = await packWrite('create', {
    promo: { ...pack, typeId: bonus.id },
  });
  assert.equal(createdPack.status, 200);
  const packId = createdPack.data.items.find(
    (item: { typeId?: string }) => item.typeId === bonus.id
  ).id;
  for (const type of [visitor, daily, bonus]) {
    const item = (await report()).items.find(({ id }) => id === type.id);
    assert.equal(item?.usageCount, 1);
    assert.equal(item?.activeUsageCount, 0);
    assert.equal(
      (await command({ action: 'set_status', id: type.id, status: 'disabled' }))
        .status,
      200
    );
    expectConflict(
      await command({ action: 'delete', id: type.id }),
      'activity_type_in_use'
    );
  }
  expectConflict(
    await saveGuest(crypto.randomUUID(), 0, { typeId: visitor.id }),
    'activity_type_disabled'
  );
  expectConflict(
    await saveReward({ typeId: daily.id }),
    'activity_type_disabled'
  );
  expectConflict(
    await packWrite('create', { promo: { ...pack, typeId: bonus.id } }),
    'activity_type_disabled'
  );
  assert.equal(
    (await saveGuest(guestId, 1, { name: 'Legacy guest edit' })).status,
    200
  );
  assert.equal(
    (
      await invoke('rewards_update', {
        id: rewardId,
        revision: 1,
        config: { ...reward, en: 'Legacy reward edit' },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await packWrite('update', {
        id: packId,
        promo: { ...pack, name: 'Legacy pack edit' },
      })
    ).status,
    200
  );
  for (const type of [visitor, daily, bonus])
    expectConflict(
      await command({ action: 'delete', id: type.id }),
      'activity_type_in_use'
    );

  // Even archived campaigns retain their bindings.
  assert.equal((await saveGuest(guestId, 2, { status: 'ended' })).status, 200);
  expectConflict(
    await command({ action: 'delete', id: visitor.id }),
    'activity_type_in_use'
  );
  assert.equal(
    (await invoke('rewards_delete', { id: rewardId, revision: 2 })).status,
    200
  );
  assert.equal((await packWrite('delete', { id: packId })).status, 200);
  for (const type of [daily, bonus])
    assert.equal(
      (await command({ action: 'delete', id: type.id })).status,
      200
    );
});

test('concurrent type deletion and binding never leave dangling references in any store', async () => {
  for (const engine of [
    'guest_trial',
    'daily_checkin',
    'pack_bonus',
  ] as const) {
    const type = await createType(engine, 'race-' + engine);
    const guest = crypto.randomUUID();
    const packInput = { promo: { ...pack, typeId: type.id } };
    const { revision } = await report();
    const packRevision = (await invoke('pack_promos_read', {})).data.revision;
    const save = () => {
      switch (engine) {
        case 'guest_trial':
          return saveGuest(guest, 0, { typeId: type.id });
        case 'daily_checkin':
          return saveReward({ typeId: type.id });
        case 'pack_bonus':
          return invoke('pack_promos_write', {
            revision: packRevision,
            action: 'create',
            ...packInput,
          });
      }
    };
    const [deleted, saved] = await Promise.all([
      invoke('activity_types_write', {
        revision,
        action: 'delete',
        id: type.id,
      }),
      save(),
    ]);
    assert.deepEqual([deleted.status, saved.status].sort(), [200, 409]);
    const retained = (await report()).items.find(({ id }) => id === type.id);
    if (saved.status === 200) {
      expectConflict(deleted, 'activity_type_in_use');
      assert.equal(retained?.usageCount, 1);
    } else {
      assert.match(saved.message, /^activity_type_(not_found|conflict)$/);
      assert.equal(retained, undefined);
    }
  }
});

test('changing the type of an existing draft races safely with deleting the new type', async () => {
  const guest = crypto.randomUUID();
  const rewardDraft = await saveReward();
  const packDraft = await packWrite('create', {
    promo: { ...pack, name: 'Pack edit race' },
  });
  assert.equal((await saveGuest(guest, 0)).status, 200);
  const edits = [
    {
      engine: 'guest_trial',
      edit: (typeId: string) => saveGuest(guest, 1, { typeId }),
    },
    {
      engine: 'daily_checkin',
      edit: (typeId: string) =>
        invoke('rewards_update', {
          id: rewardDraft.data.id,
          revision: 1,
          config: { ...reward, typeId },
        }),
    },
    {
      engine: 'pack_bonus',
      edit: (typeId: string) =>
        invoke('pack_promos_write', {
          revision: packDraft.data.revision,
          action: 'update',
          id: packDraft.data.items.find(
            (item: { name: string }) => item.name === 'Pack edit race'
          ).id,
          promo: { ...pack, typeId },
        }),
    },
  ] as const;
  for (const { engine, edit } of edits) {
    const type = await createType(engine, 'edit-race-' + engine);
    const { revision } = await report();
    const [saved, deleted] = await Promise.all([
      edit(type.id),
      invoke('activity_types_write', {
        revision,
        action: 'delete',
        id: type.id,
      }),
    ]);
    assert.deepEqual([deleted.status, saved.status].sort(), [200, 409]);
    if (saved.status === 200) {
      expectConflict(deleted, 'activity_type_in_use');
      assert.equal(
        (await report()).items.find(({ id }) => id === type.id)?.usageCount,
        1
      );
    } else {
      assert.match(saved.message, /^activity_type_(not_found|conflict)$/);
    }
  }
});

test('registered HTTP handlers expose resolved risk type IDs and reward slugs only', async () => {
  await db().insert(schema.role).values({
    id: 'type-fixture-role',
    name: 'type-fixture-role',
    title: 'Role',
    status: 'active',
  });
  await db().insert(schema.permission).values({
    id: 'type-fixture-perm',
    code: '*',
    resource: '*',
    action: '*',
    title: 'All',
  });
  await db().insert(schema.rolePermission).values({
    id: 'type-fixture-binding',
    roleId: 'type-fixture-role',
    permissionId: 'type-fixture-perm',
  });
  const agent = await createAgent({
    name: 'Type API fixture',
    roleIds: ['type-fixture-role'],
    operatorPermissions: ['*'],
  });
  const { token } = await createAgentKey({
    agentId: agent.id,
    name: 'Fixture',
    expiresAt: null,
  });
  const headers = { Authorization: 'Bearer ' + token };
  const url = 'http://localhost:3000/api';
  const reported = await routeHandler(
    activityTypesRoute,
    'GET'
  )({ request: new Request(url + '/admin/activity-types', { headers }) });
  assert.equal(reported.status, 200);
  assert.equal(reported.headers.get('Cache-Control'), 'private, no-store');
  const typed = await routeHandler(
    activityTypesRoute,
    'POST'
  )({
    request: new Request(url + '/admin/activity-types', {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'activity-types-http-fixture',
      },
      body: JSON.stringify({
        action: 'create',
        revision: (await reported.json()).data.revision,
        type: {
          ...typeFields('once_claim', 'http-once'),
          defaultRiskLink: true,
        },
      }),
    }),
  });
  assert.equal(typed.status, 200);
  const typedItem = (
    (await typed.json()).data as ActivityTypesReport
  ).items.find(({ slug }) => slug === 'http-once')!;
  const legacyGuest = crypto.randomUUID();
  const legacyReward = await saveReward();
  const typedReward = await saveReward({ kind: 'once', typeId: typedItem.id });
  assert.equal((await saveGuest(legacyGuest, 0)).status, 200);
  for (const id of [legacyReward.data.id, typedReward.data.id])
    assert.equal(
      (await invoke('rewards_publish', { id, revision: 1 })).status,
      200
    );

  const riskResponse = await routeHandler(
    riskRoute,
    'GET'
  )({ request: new Request(url + '/admin/activity-risk', { headers }) });
  assert.equal(riskResponse.status, 200);
  const riskData = (await riskResponse.json()).data;
  const riskTypes = new Map(
    riskData.applicable.map(
      ({ ref, typeId }: { ref: string; typeId: string }) => [ref, typeId]
    )
  );
  assert.equal(riskTypes.get('guest:' + legacyGuest), 'builtin:guest_trial');
  assert.equal(
    riskTypes.get('reward:' + legacyReward.data.id),
    'builtin:daily_checkin'
  );
  assert.equal(riskTypes.get('reward:' + typedReward.data.id), typedItem.id);
  const publicResponse = await routeHandler(
    publicRewardsRoute,
    'GET'
  )({ request: new Request(url + '/rewards') });
  assert.equal(publicResponse.status, 200);
  const { data } = await publicResponse.json();
  const legacyOffer = data.offers.find(
    (offer: { id: string }) => offer.id === legacyReward.data.id
  );
  const typedOffer = data.offers.find(
    (offer: { id: string }) => offer.id === typedReward.data.id
  );
  assert.equal(legacyOffer.typeSlug, 'daily-checkin');
  assert.equal(typedOffer.typeSlug, typedItem.slug);
  assert.equal(typedOffer.descriptionEn, reward.descriptionEn);
  for (const key of [
    'typeId',
    'defaultRiskLink',
    'defaults',
    'riskCapable',
    'usageCount',
  ])
    assert.equal(Object.hasOwn(typedOffer, key), false);
  assert.ok(!JSON.stringify(typedOffer).includes('Internal type metadata'));
  assert.equal(
    (await report()).items.find(({ id }) => id === typedItem.id)
      ?.activeUsageCount,
    1
  );
});

test('replayed type writes recheck the engine and filter records by current read access', async () => {
  const operation = findOperation('activity_types_write');
  const input = {
    action: 'create',
    revision: (await report()).revision,
    type: typeFields('guest_trial', 'replayed-guest'),
  };
  const key = 'activity-type-replay-test';
  const created = await executeAdmin(operation, input, actor, key);
  assert.equal(created.status, 200);
  const forbidden = await executeAdmin(
    operation,
    input,
    {
      ...actor,
      permissions: ['admin.access', 'admin.rewards.create'],
    },
    key
  ).catch(adminErrorResponse);
  assert.equal(forbidden.status, 403);
  const replay = await executeAdmin(
    operation,
    input,
    {
      ...actor,
      permissions: [
        'admin.access',
        'admin.guest.read',
        'admin.promotions.write',
      ],
    },
    key
  );
  assert.equal(replay.status, 200);
  assert.equal(replay.headers.get('Idempotency-Replayed'), 'true');
  assert.equal(replay.headers.get('Cache-Control'), 'private, no-store');
  const { data } = (await replay.json()) as { data: ActivityTypesReport };
  assert.ok(data.items.some(({ slug }) => slug === 'replayed-guest'));
  assert.ok(data.items.every(({ engine }) => engine === 'guest_trial'));
  assert.equal((await report()).revision, input.revision + 1);
});

test('custom type cap counts all statuses and leaves reserved built-ins outside the cap', async () => {
  const { revision, items } = await report();
  const custom = items
    .filter(({ builtin }) => !builtin)
    .map(
      ({ builtin, riskCapable, usageCount, activeUsageCount, ...record }) =>
        record
    );
  const now = new Date().toISOString();
  for (let index = custom.length; index < 100; index++)
    custom.push({
      ...typeFields('guest_trial', 'limit-' + index),
      engine: 'guest_trial',
      status: 'disabled',
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    });
  await db()
    .update(schema.riskRule)
    .set({ data: JSON.stringify(custom) })
    .where(eq(schema.riskRule.id, 'activity-types-v1'));
  expectConflict(
    await command({
      action: 'create',
      revision,
      type: typeFields('guest_trial', 'past-limit'),
    }),
    'activity_type_limit'
  );
  const last = custom.at(-1)!;
  assert.equal((await command({ action: 'delete', id: last.id })).status, 200);
  assert.equal((await createType('guest_trial', 'reused-slot')).builtin, false);
  assert.equal((await report()).items.length, 105);
});
