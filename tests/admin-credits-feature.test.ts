import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const directory = await mkdtemp(join(tmpdir(), 'admin-credits-feature-'));
const origin = 'http://localhost:3000';
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  AUTH_SECRET: 'isolated-credits-test-secret-not-a-real-credential',
  NODE_ENV: 'test',
  AUTH_URL: origin,
  VITE_APP_URL: origin,
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=./src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe' }
);

const { db } = await import('../src/core/db');
const { aiTask, credit, order, user, guestIdentity, guestSession } =
  await import('../src/config/db/schema');
const { GET: adminCredits } =
  await import('../src/server/admin/handlers/credits');
const { GET: userCredits } = await import('../src/routes/api/user/credits');
const { enrichCredits } = await import('../src/server/credits/enrich');
const { guestCookie } = await import('../src/server/guest/identity');
const { digest } = await import('../src/server/guest/shared');
const { adminOperations } = await import('../src/lib/admin-operations');

after(async () => {
  db().$client.close();
  await rm(directory, { recursive: true, force: true });
});

const guestId = 'credits-guest';
const anonymousId = 'credits-anonymous';
const accountId = 'credits-account';
const guestEmail = 'customer@example.test';
const guestToken = 'a'.repeat(72);
const now = new Date();

await db()
  .insert(user)
  .values([
    { id: guestId, name: 'Guest', type: 'guest', email: 'test@guest.invalid' },
    {
      id: anonymousId,
      name: 'Guest',
      type: 'guest',
      email: 'anonymous@guest.invalid',
    },
    { id: accountId, name: 'Customer', email: 'regular@example.test' },
  ]);
await db().insert(guestIdentity).values({
  id: guestId,
  email: guestEmail,
  created: now.toISOString(),
});
await db()
  .insert(guestSession)
  .values({
    id: digest(guestToken),
    owner: guestId,
    device: 'test-device',
    expires: new Date(now.getTime() + 3600000).toISOString(),
  });

function ledger(
  id: string,
  transactionScene: string,
  overrides: Partial<typeof credit.$inferInsert> = {}
): typeof credit.$inferInsert {
  return {
    id,
    userId: guestId,
    userEmail: 'test@guest.invalid',
    transactionNo: `transaction-${id}`,
    transactionScene,
    transactionType: 'consume',
    credits: -2,
    status: 'active',
    ...overrides,
  };
}

function task(
  id: string,
  overrides: Partial<typeof aiTask.$inferInsert> = {}
): typeof aiTask.$inferInsert {
  return {
    id,
    userId: guestId,
    mediaType: 'image',
    provider: 'internal-provider',
    model: 'internal-model',
    prompt: 'private prompt',
    status: 'success',
    ...overrides,
  };
}

await db()
  .insert(credit)
  .values([
    ledger('linked-credit', 'ai_task', { metadata: '{malformed' }),
    ledger('historical-credit', 'legacy_scene', {
      metadata: '{ "taskId": "historical-task", "extra": "private metadata" }',
    }),
    ledger('historical-linked-credit', 'legacy_scene', { metadata: '[]' }),
    ledger('foreign-reference', 'ai_task', {
      metadata: JSON.stringify({ taskId: 'foreign-task' }),
    }),
    ledger('purchase', 'payment', {
      transactionType: 'grant',
      credits: 10,
      orderNo: 'order-1',
      subscriptionNo: 'subscription-1',
    }),
    ledger('refund', 'refund', {
      orderNo: 'order-1',
      status: 'deleted',
      deletedAt: now,
    }),
    ledger('deduction', 'admin_deduct', { description: 'Account correction' }),
    ledger('expired', 'gift', { status: 'expired' }),
    ledger('account-only', 'gift', { userId: accountId, userEmail: null }),
    ledger('anonymous-only', 'payment', {
      userId: anonymousId,
      userEmail: 'anonymous@guest.invalid',
      orderNo: 'order-1',
    }),
  ]);
await db()
  .insert(aiTask)
  .values([
    task('linked-task', {
      creditId: 'linked-credit',
      options: JSON.stringify({
        tool: 'example-tool',
        mode: 'smart',
        quality: 'high',
        ratio: '16:9',
        prompt: 'private prompt',
      }),
    }),
    task('historical-task', {
      options: JSON.stringify({ tool: 'historical-tool', quality: 'high' }),
    }),
    task('historical-linked-task', {
      creditId: 'historical-linked-credit',
      mediaType: 'video',
      options: JSON.stringify({
        tool: 'https://hidden.test',
        mode: 'economy_v2',
      }),
    }),
    task('foreign-task', {
      userId: accountId,
      creditId: 'foreign-reference',
      options: JSON.stringify({ tool: 'foreign-tool' }),
    }),
  ]);
await db().insert(order).values({
  id: 'order-1',
  orderNo: 'order-1',
  userId: guestId,
  productName: 'Starter Pack',
  planName: 'One Time',
  status: 'paid',
  amount: 290,
  currency: 'USD',
  paymentType: 'one-time',
  paymentProvider: 'fixture',
  checkoutInfo: '{}',
});

async function adminList(
  search: string,
  permissions = [
    'admin.credits.read',
    'admin.tasks.read',
    'admin.payments.read',
    'admin.subscriptions.read',
  ]
) {
  const response = await adminCredits({
    request: new Request(`${origin}/api/admin/credits?${search}`),
    params: {},
    actor: { userId: 'admin', permissions },
  });
  const body = await response.json();
  assert.equal(body.code, 0, body.message);
  return body.data;
}

test('admin credits associate linked and historical AI tasks with safe feature fields', async () => {
  const { items } = await adminList('userType=guest');
  const linked = items.find(
    (row: { id: string }) => row.id === 'linked-credit'
  );
  assert.equal(linked.feature.kind, 'ai_tool');
  assert.equal(linked.feature.toolId, 'example-tool');
  assert.equal(linked.feature.mode, 'smart');
  assert.equal(linked.feature.ratio, '16:9');
  assert.equal(linked.feature.taskId, 'linked-task');
  assert.equal(linked.feature.taskStatus, 'success');
  assert.equal(linked.feature.model, 'internal-model');
  assert.equal(linked.userType, 'guest');
  assert.equal(linked.guestEmail, guestEmail);
  assert.equal(linked.userEmail, guestEmail);
  assert.equal('metadata' in linked, false);

  const history = items.find(
    (row: { id: string }) => row.id === 'historical-credit'
  );
  assert.equal(history.feature.toolId, 'historical-tool');
  assert.equal(history.feature.mode, 'professional');
  assert.equal(history.feature.taskId, 'historical-task');
  const historyLinked = items.find(
    (row: { id: string }) => row.id === 'historical-linked-credit'
  );
  assert.equal(historyLinked.feature.taskId, 'historical-linked-task');
  assert.equal(historyLinked.feature.mediaType, 'video');
  assert.equal(historyLinked.feature.mode, 'economy_v2');
  assert.equal(historyLinked.feature.toolId, undefined);
  const foreign = items.find(
    (row: { id: string }) => row.id === 'foreign-reference'
  );
  assert.deepEqual(foreign.feature, { kind: 'ai_tool' });
  assert.doesNotMatch(
    JSON.stringify(items),
    /private prompt|private metadata|internal-provider|hidden\.test|@guest\.invalid/
  );
});

test('admin credits associate grants and refunds with an order and preserve system descriptions', async () => {
  const { items } = await adminList('status=all');
  for (const id of ['purchase', 'refund']) {
    const entry = items.find((row: { id: string }) => row.id === id);
    assert.equal(entry.orderNo, 'order-1');
    assert.deepEqual(entry.feature, {
      kind: 'order',
      orderNo: 'order-1',
      productName: 'Starter Pack',
      planName: 'One Time',
    });
  }
  assert.equal(
    items.find((row: { id: string }) => row.id === 'purchase').subscriptionNo,
    'subscription-1'
  );
  assert.deepEqual(
    items.find((row: { id: string }) => row.id === 'deduction').feature,
    {
      kind: 'system',
      detail: 'Account correction',
    }
  );
});

test('admin credits combine scene, identity, status and verified guest email filters', async () => {
  const queries = [
    [
      'scene=ai_task&userType=guest&status=active',
      ['foreign-reference', 'linked-credit'],
    ],
    ['scene=gift&userType=user&status=all', ['account-only']],
    ['scene=refund&userType=guest&status=deleted', ['refund']],
    ['scene=gift&userType=guest&status=expired', ['expired']],
    ['scene=refund', []],
    [`search=${encodeURIComponent(guestEmail)}&scene=payment`, ['purchase']],
  ] as const;

  for (const [query, ids] of queries) {
    const { items, total } = await adminList(query);
    assert.deepEqual(items.map((row: { id: string }) => row.id).sort(), ids);
    assert.equal(total, ids.length);
  }

  const operation = adminOperations.find(({ name }) => name === 'credits_list');
  assert(operation);
  assert(
    operation.schema.safeParse({
      scene: 'ai_task',
      userType: 'guest',
      status: 'active',
    }).success
  );
});

test('an anonymous guest has no synthetic email or enrichment from a foreign order', async () => {
  const { items, total } = await adminList(`userId=${anonymousId}`);
  assert.equal(total, 1);
  assert.equal(items[0].userType, 'guest');
  assert.equal(items[0].userEmail, null);
  assert.equal(items[0].guestEmail, null);
  assert.equal(items[0].feature, null);
});

test('user credits authenticate the request, isolate ownership and return only display feature fields', async () => {
  const url = `${origin}/api/user/credits?userId=${accountId}`;
  const anonymous = await userCredits({ request: new Request(url) });
  assert.equal((await anonymous.json()).message, 'Unauthorized');
  const cookie = guestCookie(guestToken, 3600).split(';')[0];
  const response = await userCredits({
    request: new Request(url, { headers: { cookie, origin } }),
  });
  const body = await response.json();
  assert.equal(body.code, 0, body.message);
  const { items, total } = body.data;
  assert.equal(total, 7);
  assert.equal(items.length, total);
  const byId = (id: string) =>
    items.find((row: { id: string }) => row.id === id);
  assert.equal(byId('account-only'), undefined);
  assert.equal(byId('anonymous-only'), undefined);
  assert.equal(byId('refund'), undefined);
  assert.deepEqual(byId('linked-credit').feature, {
    kind: 'ai_tool',
    toolId: 'example-tool',
    mode: 'smart',
    mediaType: 'image',
  });
  assert.deepEqual(byId('historical-linked-credit').feature, {
    kind: 'ai_tool',
    mode: 'economy_v2',
    mediaType: 'video',
  });
  assert.deepEqual(byId('purchase').feature, {
    kind: 'order',
    productName: 'Starter Pack',
    planName: 'One Time',
  });
  assert.deepEqual(byId('foreign-reference').feature, { kind: 'ai_tool' });
  assert.doesNotMatch(
    JSON.stringify(items),
    /userId|orderNo|subscriptionNo|metadata|taskId|taskStatus|ratio|internal-model|internal-provider|hidden\.test|@guest\.invalid/
  );
});

test('enrichment handles a page with 100 unique task and order references', async () => {
  const credits = Array.from({ length: 100 }, (_, i) => ({
    id: `batch-credit-${i}`,
    userId: guestId,
    transactionScene: 'ai_task',
    description: null,
    metadata: JSON.stringify({ taskId: `batch-task-${i}` }),
    orderNo: `batch-order-${i}`,
  }));
  const last = credits[99]!;
  await db()
    .insert(aiTask)
    .values(
      task('batch-task-99', {
        creditId: last.id,
        options: JSON.stringify({
          tool: 'batch-tool',
          quality: 'standard',
        }),
      })
    );
  const features = await enrichCredits(credits);
  assert.equal(features.size, 100);
  const feature = features.get(last.id);
  assert.equal(feature?.kind, 'ai_tool');
  assert.equal(feature.toolId, 'batch-tool');
  assert.equal(feature.mode, 'smart');
});

test('credit-only access hides linked task identifiers and payment references', async () => {
  const { items } = await adminList('status=all', ['admin.credits.read']);
  assert.doesNotMatch(
    JSON.stringify(items),
    /order-1|linked-task|historical-task|internal-model|subscriptionNo/
  );
});
