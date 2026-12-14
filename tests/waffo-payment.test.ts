import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import {
  PaymentEventType,
  PaymentInterval,
  PaymentStatus,
  RefundStatus,
  SubscriptionCycleType,
  SubscriptionStatus,
  type PaymentInfo,
  type PaymentSession,
} from '../src/core/payment/types';

const directory = await mkdtemp(
  join(tmpdir(), 'xianfeng-tanstack-waffo-payment-')
);
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
});
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DB_SINGLETON_ENABLED: 'true',
  DATABASE_URL: `file:${directory}/test.db`,
  AUTH_SECRET: 'isolated-waffo-payment-test-not-a-real-credential',
  NODE_ENV: 'test',
  VITE_APP_URL: 'http://localhost:3000',
  WAFFO_ENABLED: 'false',
  WAFFO_ENVIRONMENT: 'test',
  WAFFO_MERCHANT_ID: 'MER_test',
  WAFFO_STORE_ID: 'STO_test',
  WAFFO_PRIVATE_KEY: privateKey,
  WAFFO_WEBHOOK_PUBLIC_KEY: publicKey,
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
const { WaffoProvider } = await import('../src/core/payment/waffo');
const { credit, order, subscription, user } =
  await import('../src/config/db/schema');
const {
  handleCheckoutSuccess,
  handleSubscriptionRenewal,
  handleWebhook,
  refundOrder,
  settleCheckoutOrder,
} = await import('../src/modules/payment/service');

after(async () => {
  db().$client.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
});

const buyerId = 'waffo-buyer';
await db().insert(user).values({
  id: buyerId,
  name: 'Buyer',
  email: 'waffo-buyer@example.test',
});

async function readOrder(orderNo: string): Promise<typeof order.$inferSelect> {
  const [row] = await db()
    .select()
    .from(order)
    .where(eq(order.orderNo, orderNo));
  assert.ok(row);
  return row;
}

async function createOrder(orderNo: string, paymentType = 'one-time') {
  await db()
    .insert(order)
    .values({
      id: orderNo,
      orderNo,
      userId: buyerId,
      status: 'created',
      amount: 2900,
      currency: 'usd',
      productId:
        paymentType === 'one-time' ? 'starter_lifetime' : 'pro_monthly',
      paymentType,
      paymentInterval: paymentType === 'subscription' ? 'month' : undefined,
      paymentProvider: 'waffo',
      paymentSessionId: orderNo,
      checkoutInfo: JSON.stringify({
        waffo: { storeId: 'STO_test', environment: 'test' },
      }),
      creditsAmount: 50,
      creditsValidDays: 30,
    });
  return readOrder(orderNo);
}

function checkout(
  orderNo: string,
  override: Partial<PaymentInfo> = {}
): PaymentSession {
  const transactionId = `PAY_${orderNo}`;
  return {
    provider: 'waffo',
    checkoutSessionId: orderNo,
    paymentStatus: PaymentStatus.SUCCESS,
    paymentResult: { id: transactionId },
    metadata: { waffoStoreId: 'STO_test', waffoEnvironment: 'test' },
    paymentInfo: {
      transactionId,
      amount: 2900,
      currency: 'USD',
      paymentAmount: 3190,
      paymentCurrency: 'USD',
      ...override,
    },
  };
}

function subscriptionPayment(
  orderNo: string,
  month: number,
  override: Partial<PaymentInfo> = {}
): PaymentSession {
  const transactionId = `PAY_${orderNo}_${month}`;
  const subscriptionId = `ORD_${orderNo}`;
  return {
    ...checkout(orderNo, {
      transactionId,
      paidAt: new Date(Date.UTC(2026, month, 1)),
      subscriptionCycleType:
        month === 0
          ? SubscriptionCycleType.CREATE
          : SubscriptionCycleType.RENEWAL,
      ...override,
    }),
    paymentResult: { id: transactionId },
    subscriptionId,
    subscriptionResult: { id: subscriptionId },
    metadata: {
      waffoStoreId: 'STO_test',
      waffoEnvironment: 'test',
      waffoPeriodNumber: month + 1,
    },
    subscriptionInfo: {
      subscriptionId,
      interval: PaymentInterval.MONTH,
      intervalCount: 1,
      currentPeriodStart: new Date(Date.UTC(2026, month, 1)),
      currentPeriodEnd: new Date(Date.UTC(2026, month + 1, 1)),
      status: SubscriptionStatus.ACTIVE,
    },
  };
}

async function grantsFor(
  orderNo: string
): Promise<(typeof credit.$inferSelect)[]> {
  return db().select().from(credit).where(eq(credit.orderNo, orderNo));
}

test('Waffo cannot settle with a mismatched amount or currency, a zero charge, or a missing payment ID', async () => {
  const row = await createOrder('waffo-invalid-payment');
  for (const override of [
    { amount: 1 },
    { currency: 'EUR' },
    { paymentCurrency: 'EUR' },
    { paymentAmount: 0 },
    { transactionId: undefined },
  ]) {
    await assert.rejects(
      settleCheckoutOrder(row, checkout(row.orderNo, override), 'waffo')
    );
  }
  assert.equal((await readOrder(row.orderNo)).status, 'created');
  assert.deepEqual(await grantsFor(row.orderNo), []);
});

test('Waffo records the charged amount separately from the catalog amount and claims a stale order only once', async () => {
  const row = await createOrder('waffo-one-time');
  const session = checkout(row.orderNo);
  await handleCheckoutSuccess(session, 'waffo');
  // The browser return obtained its own snapshot before the webhook committed.
  await settleCheckoutOrder(row, session, 'waffo');
  const paid = await readOrder(row.orderNo);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.amount, 2900);
  assert.equal(paid.paymentAmount, 3190);
  assert.equal(paid.paymentCurrency?.toLowerCase(), 'usd');
  assert.equal(paid.transactionId, session.paymentInfo?.transactionId);
  assert.deepEqual(
    (await grantsFor(row.orderNo)).map((entry) => entry.credits),
    [50]
  );
});

test('Waffo cannot settle an order previously created under a different store or environment', async () => {
  const row = await createOrder('waffo-wrong-environment');
  for (const waffo of [
    { storeId: 'STO_test', environment: 'prod' },
    { storeId: 'STO_other', environment: 'test' },
  ]) {
    await db()
      .update(order)
      .set({ checkoutInfo: JSON.stringify({ waffo }) })
      .where(eq(order.orderNo, row.orderNo));
    await assert.rejects(
      handleCheckoutSuccess(checkout(row.orderNo), 'waffo'),
      /store or environment/
    );
  }
  assert.equal((await readOrder(row.orderNo)).status, 'created');
  assert.deepEqual(await grantsFor(row.orderNo), []);
});

test('Waffo rejects tampered, unsigned, cross-store and cross-environment webhook requests', async () => {
  const row = await createOrder('waffo-invalid-webhook');
  const malformedRequests = [
    { storeId: 'STO_test', mode: 'test', tamper: true, signed: true },
    { storeId: 'STO_test', mode: 'test', tamper: false, signed: false },
    { storeId: 'STO_other', mode: 'test', tamper: false, signed: true },
    { storeId: 'STO_test', mode: 'prod', tamper: false, signed: true },
  ];
  for (const { storeId, mode, tamper, signed } of malformedRequests) {
    const timestamp = Date.now();
    const body = JSON.stringify({
      id: 'PAY_invalidWebhook',
      eventId: 'PAY_invalidWebhook',
      eventType: 'order.completed',
      timestamp: new Date(timestamp).toISOString(),
      storeId,
      mode,
      data: { orderMerchantExternalId: row.orderNo },
    });
    const signature = sign(
      'RSA-SHA256',
      Buffer.from(`${timestamp}.${body}`),
      privateKey
    ).toString('base64');
    const req = new Request('http://localhost/api/payment/notify/waffo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(signed
          ? { 'X-Waffo-Signature': `t=${timestamp},v1=${signature}` }
          : {}),
      },
      body: tamper ? `${body} ` : body,
    });
    await assert.rejects(
      handleWebhook({ req, provider: 'waffo' }),
      /signature|store|environment/i
    );
  }
  assert.equal((await readOrder(row.orderNo)).status, 'created');
  assert.deepEqual(await grantsFor(row.orderNo), []);
});

test('Waffo initial subscription confirmation requires billing data and settles exactly once', async () => {
  const row = await createOrder('waffo-initial-subscription', 'subscription');
  await assert.rejects(
    settleCheckoutOrder(row, checkout(row.orderNo), 'waffo')
  );
  assert.equal((await readOrder(row.orderNo)).status, 'created');
  assert.deepEqual(await grantsFor(row.orderNo), []);

  const session = subscriptionPayment(row.orderNo, 0);
  await handleCheckoutSuccess(session, 'waffo');
  await settleCheckoutOrder(row, session, 'waffo');
  const paid = await readOrder(row.orderNo);
  const subscriptions = await db()
    .select()
    .from(subscription)
    .where(
      and(
        eq(subscription.paymentProvider, 'waffo'),
        eq(subscription.subscriptionId, session.subscriptionId!)
      )
    );
  assert.equal(paid.status, 'paid');
  assert.equal(subscriptions.length, 1);
  assert.equal(subscriptions[0].subscriptionNo, paid.subscriptionNo);
  assert.equal(subscriptions[0].amount, 2900);
  assert.equal(subscriptions[0].currency, 'usd');
  assert.deepEqual(
    (await grantsFor(row.orderNo)).map((entry) => entry.credits),
    [50]
  );
});

test('sparse Waffo lifecycle events preserve billing dates and ignore stale or terminal status changes', async (t) => {
  const row = await createOrder('waffo-lifecycle', 'subscription');
  const initial = subscriptionPayment(row.orderNo, 0);
  await handleCheckoutSuccess(initial, 'waffo');

  let status = SubscriptionStatus.PENDING_CANCEL;
  let timestamp = '2026-01-09T00:00:00Z';
  t.mock.method(WaffoProvider.prototype, 'getPaymentEvent', async () => ({
    eventType:
      status === SubscriptionStatus.CANCELED
        ? PaymentEventType.SUBSCRIBE_CANCELED
        : PaymentEventType.SUBSCRIBE_UPDATED,
    eventResult: {},
    paymentSession: {
      provider: 'waffo',
      subscriptionId: initial.subscriptionId,
      metadata: {
        ...initial.metadata,
        eventTimestamp: timestamp,
        waffoStatus: status,
        waffoCanceledAt:
          status !== SubscriptionStatus.ACTIVE
            ? new Date(timestamp)
            : undefined,
        waffoCanceledEndAt:
          status !== SubscriptionStatus.ACTIVE
            ? initial.subscriptionInfo?.currentPeriodEnd
            : undefined,
      },
    },
  }));
  async function deliver() {
    await handleWebhook({
      req: new Request('http://localhost/api/payment/notify/waffo', {
        method: 'POST',
      }),
      provider: 'waffo',
    });
    const [updated]: (typeof subscription.$inferSelect)[] = await db()
      .select()
      .from(subscription)
      .where(eq(subscription.subscriptionId, initial.subscriptionId!));
    assert.deepEqual(
      updated.currentPeriodStart,
      initial.subscriptionInfo?.currentPeriodStart
    );
    assert.deepEqual(
      updated.currentPeriodEnd,
      initial.subscriptionInfo?.currentPeriodEnd
    );
    return updated;
  }

  assert.equal((await deliver()).status, SubscriptionStatus.PENDING_CANCEL);
  status = SubscriptionStatus.ACTIVE;
  timestamp = '2026-01-10T00:00:00Z';
  const reopened = await deliver();
  assert.equal(reopened.status, SubscriptionStatus.ACTIVE);
  assert.equal(reopened.canceledAt, null);
  assert.equal(reopened.canceledEndAt, null);
  timestamp = '2026-01-09T00:00:00Z';
  status = SubscriptionStatus.PENDING_CANCEL;
  assert.equal((await deliver()).status, SubscriptionStatus.ACTIVE);

  timestamp = '2026-02-01T00:00:00Z';
  status = SubscriptionStatus.CANCELED;
  assert.equal((await deliver()).status, SubscriptionStatus.CANCELED);
  timestamp = '2026-02-02T00:00:00Z';
  status = SubscriptionStatus.ACTIVE;
  assert.equal((await deliver()).status, SubscriptionStatus.CANCELED);
});

test('Waffo renewals apply paid periods once without moving subscription dates backward', async () => {
  const row = await createOrder('waffo-renewal', 'subscription');
  const initial = subscriptionPayment(row.orderNo, 0);
  await handleCheckoutSuccess(initial, 'waffo');

  await assert.rejects(
    handleSubscriptionRenewal(
      subscriptionPayment(row.orderNo, 1, { amount: 1 }),
      'waffo'
    )
  );

  // A newer billing period can arrive before an older one. Each paid period
  // gets its own order, but the subscription dates must reflect the newest one.
  const newer = subscriptionPayment(row.orderNo, 2);
  const older = subscriptionPayment(row.orderNo, 1);
  await handleSubscriptionRenewal(newer, 'waffo');
  await handleSubscriptionRenewal(older, 'waffo');
  await Promise.all([
    handleSubscriptionRenewal(older, 'waffo'),
    handleSubscriptionRenewal(newer, 'waffo'),
    handleSubscriptionRenewal(
      subscriptionPayment(row.orderNo, 2, { transactionId: 'PAY_samePeriod' }),
      'waffo'
    ),
  ]);

  const renewals: (typeof order.$inferSelect)[] = await db()
    .select()
    .from(order)
    .where(
      and(
        eq(order.paymentType, 'renew'),
        eq(order.subscriptionId, initial.subscriptionId!)
      )
    );
  assert.equal(renewals.length, 2);
  assert.deepEqual(
    new Set(renewals.map((renewal) => renewal.transactionId)),
    new Set([
      older.paymentInfo?.transactionId,
      newer.paymentInfo?.transactionId,
    ])
  );
  for (const renewal of renewals) {
    assert.deepEqual(
      (await grantsFor(renewal.orderNo)).map((entry) => entry.credits),
      [50]
    );
  }
  const [updated] = await db()
    .select()
    .from(subscription)
    .where(eq(subscription.subscriptionId, initial.subscriptionId!));
  assert.deepEqual(
    updated.currentPeriodStart,
    newer.subscriptionInfo?.currentPeriodStart
  );
  assert.deepEqual(
    updated.currentPeriodEnd,
    newer.subscriptionInfo?.currentPeriodEnd
  );
});

test('Waffo refunds only reverse credits after a matching full refund is confirmed', async (t) => {
  const row = await createOrder('waffo-full-refund');
  const session = checkout(row.orderNo);
  await handleCheckoutSuccess(session, 'waffo');
  const transactionId = session.paymentInfo!.transactionId!;
  const providerResult = {
    refundId: 'TKT_fullRefund',
    status: RefundStatus.PENDING,
    amount: 3190,
    refundResult: {},
  };
  const submit = t.mock.method(
    WaffoProvider.prototype,
    'refundPayment',
    async () => providerResult
  );
  const lookup = t.mock.method(
    WaffoProvider.prototype,
    'getRefund',
    async () => ({
      ...providerResult,
      status: RefundStatus.SUCCEEDED,
    })
  );
  let reportedAmount = 100;
  t.mock.method(WaffoProvider.prototype, 'getPaymentEvent', async () => ({
    eventType: PaymentEventType.PAYMENT_REFUNDED,
    eventResult: {},
    refund: {
      refundReference: row.orderNo,
      transactionId,
      currency: 'USD',
      refund: {
        ...providerResult,
        amount: reportedAmount,
        status: RefundStatus.SUCCEEDED,
      },
    },
  }));
  const deliver = () =>
    handleWebhook({
      req: new Request('http://localhost/api/payment/notify/waffo', {
        method: 'POST',
      }),
      provider: 'waffo',
    });

  const pending = await refundOrder({
    orderNo: row.orderNo,
    operatorId: 'admin',
  });
  assert.equal(pending.refundStatus, RefundStatus.PENDING);
  assert.equal((await readOrder(row.orderNo)).status, 'refunding');
  assert.deepEqual(
    (await grantsFor(row.orderNo)).map((entry) => entry.remainingCredits),
    [50]
  );

  await assert.rejects(deliver(), /full charge/);
  assert.equal((await readOrder(row.orderNo)).status, 'refunding');
  assert.equal(lookup.mock.callCount(), 0);

  reportedAmount = 3190;
  await deliver();
  await deliver();
  const completed = await readOrder(row.orderNo);
  assert.equal(completed.status, 'refunded');
  assert.equal(completed.refundAmount, 3190);
  const entries = await grantsFor(row.orderNo);
  assert.equal(
    entries.find((entry) => entry.transactionType === 'grant')
      ?.remainingCredits,
    0
  );
  assert.deepEqual(
    entries
      .filter((entry) => entry.transactionType === 'consume')
      .map((entry) => entry.credits),
    [-50]
  );
  assert.equal(submit.mock.callCount(), 1);
  assert.equal(lookup.mock.callCount(), 1);
});

test('a declined Waffo refund releases the pending order and retains its credits', async (t) => {
  const row = await createOrder('waffo-declined-refund');
  const session = checkout(row.orderNo);
  await handleCheckoutSuccess(session, 'waffo');
  const pending = {
    refundId: 'TKT_declinedRefund',
    status: RefundStatus.PENDING,
    amount: 3190,
    refundResult: {},
  };
  const failed = { ...pending, status: RefundStatus.FAILED };
  t.mock.method(WaffoProvider.prototype, 'refundPayment', async () => pending);
  t.mock.method(WaffoProvider.prototype, 'getRefund', async () => failed);
  t.mock.method(WaffoProvider.prototype, 'getPaymentEvent', async () => ({
    eventType: PaymentEventType.PAYMENT_REFUNDED,
    eventResult: {},
    refund: {
      refundReference: row.orderNo,
      transactionId: session.paymentInfo!.transactionId!,
      currency: 'USD',
      refund: failed,
    },
  }));
  await refundOrder({ orderNo: row.orderNo, operatorId: 'admin' });
  await handleWebhook({
    req: new Request('http://localhost/api/payment/notify/waffo', {
      method: 'POST',
    }),
    provider: 'waffo',
  });
  assert.equal((await readOrder(row.orderNo)).status, 'paid');
  assert.deepEqual(
    (await grantsFor(row.orderNo)).map((entry) => entry.remainingCredits),
    [50]
  );
});
