import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'admin-guest-dashboard-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + join(dir, 'dashboard.db'),
  NODE_ENV: 'test',
  VITE_APP_URL: 'http://localhost:3000',
  AUTH_URL: 'http://localhost:3000',
  AUTH_SECRET: 'isolated-dashboard-test-not-a-credential',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=./src/config/db/schema.sqlite.ts',
    '--url=' + process.env.DATABASE_URL,
    '--force',
  ],
  { stdio: 'pipe' }
);

const { db } = await import('../src/core/db');
const schema = await import('../src/config/db/schema');
const { defaults } = await import('../src/lib/guest-policy');
const { runAdminRoute } = await import('../src/server/admin/execute');
const { createAgent, createAgentKey } =
  await import('../src/modules/admin-access/service');

after(async () => {
  db().$client.close();
  await rm(dir, { recursive: true, force: true });
});

test('guest overview joins daily quotas, task origins and verified emails by owner', async () => {
  const date = new Date();
  const utcDate = date.toISOString().slice(0, 10);
  const zone =
    date.getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Honolulu';
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    dateStyle: 'short',
  }).format(date);
  assert.notEqual(today, utcDate);
  const cfg = { ...defaults, zone, budget: 100 };
  const campaign = {
    name: 'Trial',
    start: '2000-01-01T00:00:00.000Z',
    end: '2099-01-01T00:00:00.000Z',
    status: 'active',
    daily: false,
    n: 1,
    ip: 2,
    tools: [],
    models: [],
    specs: [],
    quantity: 1,
    dayCount: 25,
    dayBudget: 50,
    budget: 75,
    maxCost: 20,
    alert: 80,
  };

  await db().insert(schema.role).values({
    id: 'reader-role',
    name: 'dashboard-reader',
    title: 'Guest reader',
    status: 'active',
  });
  await db().insert(schema.permission).values({
    id: 'guest-read',
    code: 'admin.guest.read',
    resource: 'guest',
    action: 'read',
    title: 'Read guest dashboard',
  });
  await db().insert(schema.rolePermission).values({
    id: 'reader-grant',
    roleId: 'reader-role',
    permissionId: 'guest-read',
  });
  const agent = await createAgent({
    name: 'Dashboard reader',
    roleIds: ['reader-role'],
    operatorPermissions: ['*'],
  });
  const { token } = await createAgentKey({
    agentId: agent.id,
    name: 'Read test',
    expiresAt: new Date(Date.now() + 60_000),
  });

  const created = '2026-04-15T02:10:12.000Z';
  await db()
    .insert(schema.user)
    .values([
      {
        id: 'guest-bound',
        name: 'Bound guest',
        email: 'bound-placeholder@example.test',
        type: 'guest',
      },
      {
        id: 'guest-anon',
        name: 'Anonymous guest',
        email: 'anon-placeholder@example.test',
        type: 'guest',
      },
      {
        id: 'guest-direct-purchase',
        name: 'Paid guest',
        email: 'direct-placeholder@example.test',
        type: 'guest',
      },
      { id: 'registered', name: 'User', email: 'registered@example.test' },
    ]);
  await db()
    .insert(schema.guestIdentity)
    .values({ id: 'guest-bound', email: 'verified@example.test', created });
  await db()
    .insert(schema.riskRule)
    .values([
      { id: 'site', revision: 1, data: JSON.stringify(cfg) },
      { id: 'device:abcd', revision: 1, data: '2099-01-01T00:00:00.000Z' },
    ]);
  await db().insert(schema.riskEvent).values({
    id: 'event-bound',
    owner: 'guest-bound',
    reason: 'email_bound',
    created,
  });
  await db()
    .insert(schema.promotionCampaign)
    .values([
      { id: 'trial', revision: 1, data: JSON.stringify(campaign) },
      {
        id: 'draft',
        revision: 1,
        data: JSON.stringify({ ...campaign, status: 'draft' }),
      },
    ]);
  await db()
    .insert(schema.promotionBudget)
    .values([
      { id: 'site', spent: 30, held: 10 },
      { id: 'trial', spent: 20, held: 10 },
      { id: 'trial:' + today, spent: 8, held: 4 },
      { id: 'trial:' + utcDate, spent: 999, held: 999 },
    ]);
  await db()
    .insert(schema.promotionUsage)
    .values([
      { id: 'trial:day:' + today, used: 3 },
      { id: 'trial:day:' + utcDate, used: 999 },
    ]);
  await db()
    .insert(schema.order)
    .values(
      ['guest-bound', 'guest-direct-purchase', 'registered'].map((userId) => ({
        id: 'order-' + userId,
        orderNo: 'no-' + userId,
        userId,
        status: 'paid',
        amount: 290,
        currency: 'usd',
        paymentProvider: 'fixture',
        checkoutInfo: '{}',
      }))
    );
  const keys = JSON.stringify({
    counters: [
      ['trial:all:ip:abcd', 2],
      ['trial:all:device:0123-ffff', 1],
      ['other', 1],
    ],
  });
  await db()
    .insert(schema.promotionReservation)
    .values([
      {
        id: 'task-complete',
        owner: 'guest-bound',
        campaign: 'trial',
        state: 'success',
        cost: 20,
        created,
        data: keys,
      },
      {
        id: 'task-missing',
        owner: 'guest-anon',
        campaign: 'trial',
        state: 'failed',
        cost: 0,
        created,
        data: keys,
      },
      {
        id: 'task-paid',
        owner: 'guest-bound',
        campaign: 'paid',
        state: 'held',
        cost: 0,
        created,
        data: keys,
      },
      ...Array.from({ length: 51 }, (_, index) => ({
        id: 'historical-' + index,
        owner: 'guest-bound',
        campaign: 'trial',
        state: 'success',
        cost: 0,
        created: '2025-01-01T00:00:00.000Z',
        data: keys,
      })),
    ]);
  const task = {
    userId: 'guest-bound',
    provider: 'fixture',
    model: 'fixture-model',
    prompt: 'Private input',
    mediaType: 'image',
  };
  await db()
    .insert(schema.aiTask)
    .values([
      {
        ...task,
        id: 'task-complete',
        status: 'success',
        options: '{"tool":"untrusted-option","private":"private input"}',
      },
      { ...task, id: 'task-paid', status: 'pending', options: '{malformed' },
    ]);

  await db()
    .insert(schema.taskRun)
    .values(
      ['task-complete', 'task-paid'].map((id) => ({
        id,
        userId: 'guest-bound',
        requestId: 'req-' + id,
        category: 'ai',
        typeKey: 'ai',
        status: id === 'task-complete' ? 'success' : 'pending',
        stage: 'submission',
        createdAt: new Date(created),
        updatedAt: new Date(created),
        version: 0,
        parameters:
          id === 'task-complete'
            ? JSON.stringify({
                entry: { tool: 'fixture-tool', page: '/tools/fixture' },
              })
            : '{malformed',
      }))
    );

  const request = (bearer?: string) =>
    new Request('http://localhost:3000/api/admin/guest', {
      headers: bearer ? { Authorization: 'Bearer ' + bearer } : {},
    });
  assert.equal(
    (await runAdminRoute('guest_overview', { request: request() })).status,
    401
  );
  const reply = await runAdminRoute('guest_overview', {
    request: request(token),
  });
  assert.match(reply.headers.get('cache-control') ?? '', /\bno-store\b/);
  const body = await reply.text();
  assert(!body.includes('Private input'));
  assert(!body.includes('private input'));
  assert(!body.includes('bound-placeholder@example.test'));
  const { code, data } = JSON.parse(body);
  assert.equal(reply.status, 200);
  assert.equal(code, 0);
  assert.deepEqual(data.cfg, { ...cfg, revision: 1 });
  assert.deepEqual(
    data.campaigns.find((entry: { id: string }) => entry.id === 'trial'),
    { ...campaign, id: 'trial', revision: 1 }
  );
  assert.equal(data.today, today);
  assert.deepEqual(data.campaignStats, {
    trial: {
      daySpent: 8,
      dayHeld: 4,
      dayCount: 3,
      totalAttempts: 53,
      successAttempts: 52,
      occupied: 52,
    },
    draft: {
      daySpent: 0,
      dayHeld: 0,
      dayCount: 0,
      totalAttempts: 0,
      successAttempts: 0,
      occupied: 0,
    },
  });
  assert.deepEqual(
    data.budgets.sort((a: { id: string }, b: { id: string }) =>
      a.id.localeCompare(b.id)
    ),
    [
      { id: 'site', spent: 30, held: 10 },
      { id: 'trial', spent: 20, held: 10 },
    ]
  );
  assert.deepEqual(data.events, [
    { id: 'event-bound', owner: 'guest-bound', reason: 'email_bound', created },
  ]);
  assert.deepEqual(data.blocks, [
    { id: 'device:abcd', revision: 1, data: '2099-01-01T00:00:00.000Z' },
  ]);
  assert.equal(data.total, 3);
  assert.equal(data.participants, 2);
  assert.equal(data.paid, 1);
  assert.equal(data.paidVisitors, 2);
  assert.equal(data.attempts.length, 50);
  const complete = data.attempts.find(
    (row: { id: string }) => row.id === 'task-complete'
  );
  assert.deepEqual(complete, {
    id: 'task-complete',
    owner: 'guest-bound',
    state: 'success',
    created,
    cost: 20,
    campaign: 'trial',
    keys: ['ip:abcd', 'device:0123-ffff'],
    tool: 'fixture-tool',
    model: 'fixture-model',
    taskStatus: 'success',
    guestEmail: 'verified@example.test',
    isPaid: false,
  });
  const missing = data.attempts.find(
    (row: { id: string }) => row.id === 'task-missing'
  );
  assert.deepEqual(
    [missing.tool, missing.model, missing.taskStatus, missing.guestEmail],
    [null, null, null, null]
  );
  const paid = data.attempts.find(
    (row: { id: string }) => row.id === 'task-paid'
  );
  assert.deepEqual(
    [paid.isPaid, paid.tool, paid.taskStatus],
    [true, null, 'pending']
  );
  const visitor = data.visitors.find(
    (row: { id: string }) => row.id === 'guest-bound'
  );
  assert.equal(visitor.verified, created);
  assert.equal(visitor.email, 'verified@example.test');
  assert.equal(visitor.purchases, 1);
  assert(Number.isFinite(Date.parse(visitor.created)));
  assert.equal(
    data.visitors.find((row: { id: string }) => row.id === 'guest-anon').email,
    null
  );
});
