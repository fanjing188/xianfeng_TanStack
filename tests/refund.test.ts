import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

// Isolated SQLite DB; no application modules load before the env is set.
const directory = await mkdtemp(
  join(tmpdir(), 'xianfeng-tanstack-refund-test-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DB_SINGLETON_ENABLED: 'true',
  STRIPE_SECRET_KEY: 'sk_test_local_mock_only',
  DATABASE_URL: `file:${directory}/test.db`,
  AUTH_SECRET: 'isolated-refund-test-secret-not-a-real-credential',
  NODE_ENV: 'test',
  VITE_APP_URL: 'http://localhost:3000',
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
  { stdio: 'pipe', env: process.env }
);
const { db } = await import('../src/core/db');
const schema = await import('../src/config/db/schema');
const { refundOrder } = await import('../src/modules/payment/service');
const { StripeProvider } = await import('../src/core/payment/stripe');
const { RefundStatus } = await import('../src/core/payment/types');
const { getBalance, consume } = await import('../src/modules/credits/service');

let seq = 0;
async function paidOrder(
  userId: string,
  values: Partial<typeof schema.order.$inferInsert> = {}
) {
  const orderNo = `ORD-${++seq}`;
  await db()
    .insert(schema.order)
    .values({
      id: orderNo,
      orderNo,
      userId,
      status: 'paid',
      amount: 0,
      paymentAmount: 0,
      currency: 'usd',
      paymentProvider: 'stripe',
      checkoutInfo: '{}',
      paymentType: 'one-time',
      ...values,
    });
  return orderNo;
}
async function grant(
  userId: string,
  credits: number,
  orderNo: string,
  expiresAt: Date | null = null
) {
  await db()
    .insert(schema.credit)
    .values({
      id: `c-${++seq}`,
      userId,
      orderNo,
      transactionNo: `t-${seq}`,
      transactionType: 'grant',
      transactionScene: 'payment',
      credits,
      remainingCredits: credits,
      status: 'active',
      expiresAt,
    });
}
async function orderRow(orderNo: string) {
  const [row] = await db()
    .select()
    .from(schema.order)
    .where(eq(schema.order.orderNo, orderNo));
  return row;
}

before(async () => {
  await db()
    .insert(schema.user)
    .values([
      { id: 'u1', name: 'A', email: 'a@example.test' },
      { id: 'u2', name: 'B', email: 'b@example.test' },
      { id: 'u3', name: 'C', email: 'c@example.test' },
    ]);
});
after(async () => {
  db().$client.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
});

test('pending refund preserves credits and refreshes without resubmitting', async (t) => {
  const orderNo = await paidOrder('u1', {
    amount: 700,
    paymentAmount: 700,
    creditsAmount: 10,
  });
  await grant('u1', 10, orderNo);
  const balance = await getBalance('u1');
  const refund = {
    refundId: 're_mock',
    status: RefundStatus.PENDING,
    amount: 700,
    refundResult: {},
  };
  const submit = t.mock.method(
    StripeProvider.prototype,
    'refundPayment',
    async () => refund
  );
  const lookup = t.mock.method(
    StripeProvider.prototype,
    'getRefund',
    async () => ({
      ...refund,
      status: RefundStatus.SUCCEEDED,
    })
  );
  const request = { orderNo, operatorId: 'admin' };
  const pending = await refundOrder(request);
  assert.equal(pending.refundStatus, RefundStatus.PENDING);
  assert.equal(await getBalance('u1'), balance);
  assert.equal((await orderRow(orderNo)).status, 'refunding');
  const settled = await refundOrder({ ...request, deductCredits: 0 });
  assert.equal(settled.refundStatus, RefundStatus.SUCCEEDED);
  assert.equal((await orderRow(orderNo)).status, 'refunded');
  assert.equal(await getBalance('u1'), balance - 10);
  assert.equal(submit.mock.callCount(), 1);
  assert.equal(lookup.mock.callCount(), 1);
});

test('refund deducts the order grant first, marks the order refunded and cannot run twice', async () => {
  const orderNo = await paidOrder('u1', { creditsAmount: 100 });
  // An earlier-expiring grant from another order would win plain FIFO.
  await grant('u1', 50, 'OTHER', new Date(Date.now() + 86400_000));
  await grant('u1', 100, orderNo);

  const result = await refundOrder({
    orderNo,
    operatorId: 'admin',
    reason: 'test',
  });
  assert.equal(result.creditsDeducted, 100);
  assert.equal(await getBalance('u1'), 50);

  const [other] = await db()
    .select()
    .from(schema.credit)
    .where(eq(schema.credit.orderNo, 'OTHER'));
  assert.equal(other.remainingCredits, 50, 'other grant untouched');
  const [record] = await db()
    .select()
    .from(schema.credit)
    .where(
      and(
        eq(schema.credit.orderNo, orderNo),
        eq(schema.credit.transactionType, 'consume')
      )
    );
  assert.equal(record.credits, -100);
  assert.equal(record.transactionScene, 'refund');

  const row = await orderRow(orderNo);
  assert.equal(row.status, 'refunded');
  assert.ok(row.refundedAt);
  assert.equal(JSON.parse(row.refundResult!).operatorId, 'admin');

  await assert.rejects(
    refundOrder({ orderNo, operatorId: 'admin' }),
    /Only paid orders/
  );
  assert.equal(await getBalance('u1'), 50, 'second attempt deducts nothing');
});

test('partly spent credits: deducts from other grants, never below zero', async () => {
  const orderNo = await paidOrder('u2', { creditsAmount: 100 });
  await grant('u2', 100, orderNo);
  await grant('u2', 30, 'OTHER2');
  assert.equal((await consume({ userId: 'u2', credits: 80 })).success, true);
  assert.equal(await getBalance('u2'), 50);

  const result = await refundOrder({ orderNo, operatorId: 'admin' });
  assert.equal(result.creditsRequested, 100);
  assert.equal(result.creditsDeducted, 50);
  assert.equal(await getBalance('u2'), 0);
});

test('deductCredits override, including 0', async () => {
  const orderNo = await paidOrder('u3', { creditsAmount: 100 });
  await grant('u3', 100, orderNo);
  const result = await refundOrder({
    orderNo,
    operatorId: 'admin',
    deductCredits: 0,
  });
  assert.equal(result.creditsDeducted, 0);
  assert.equal(await getBalance('u3'), 100);
});

test('paid order on an unconfigured provider is rejected without changing state', async () => {
  const orderNo = await paidOrder('u3', {
    amount: 999,
    paymentProvider: 'unconfigured-test-provider',
    paymentAmount: 999,
    creditsAmount: 10,
  });
  await assert.rejects(
    refundOrder({ orderNo, operatorId: 'admin' }),
    /not supported for provider/
  );
  const row = await orderRow(orderNo);
  assert.equal(row.status, 'paid');
  assert.equal(row.refundResult, null);
});

test('an in-flight refund blocks a second one', async () => {
  const orderNo = await paidOrder('u3');
  await db()
    .update(schema.order)
    .set({ status: 'refunding' })
    .where(eq(schema.order.orderNo, orderNo));
  await assert.rejects(
    refundOrder({ orderNo, operatorId: 'admin' }),
    /already in progress/
  );
});

test('admin refund failures redact provider diagnostics in the response and journal', async (t) => {
  const { executeAdmin, findOperation } =
    await import('../src/server/admin/execute');
  const orderNo = await paidOrder('u2', { amount: 700, paymentAmount: 700 });
  const provider = t.mock.method(
    StripeProvider.prototype,
    'refundPayment',
    async () => {
      throw new Error('fixture provider diagnostic');
    }
  );
  const response = await executeAdmin(
    findOperation('orders_refund'),
    { orderNo },
    {
      userId: 'u1',
      permissions: ['admin.payments.refund'],
    }
  );
  assert.equal(provider.mock.callCount(), 1);
  assert.equal(response.status, 500);
  assert.equal(
    (await response.json()).message,
    'Refund outcome needs verification'
  );
  const journal = await db()
    .select()
    .from(schema.adminExecution)
    .where(eq(schema.adminExecution.targetId, orderNo));
  assert.equal(journal.length, 1);
  assert.doesNotMatch(journal[0].response ?? '', /fixture provider diagnostic/);
});

test('default refund deducts the combined grant on a bonus order', async () => {
  const orderNo = await paidOrder('u1', {
    creditsAmount: 15,
    checkoutInfo: JSON.stringify({
      purchaseBonus: {
        campaignId: 'holiday',
        baseCredits: 10,
        bonusCredits: 5,
        totalCredits: 15,
        creditsValidDays: null,
      },
    }),
  });
  await grant('u1', 15, orderNo);
  const result = await refundOrder({ orderNo, operatorId: 'admin' });
  assert.equal(result.creditsRequested, 15);
  assert.equal(result.creditsDeducted, 15);
});
