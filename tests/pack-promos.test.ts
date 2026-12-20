import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test, type TestContext } from 'node:test';
import {
  generateSQLiteDrizzleJson,
  generateSQLiteMigration,
} from 'drizzle-kit/api';
import { eq } from 'drizzle-orm';

import {
  PaymentStatus,
  PaymentType,
  RefundStatus,
} from '../src/core/payment/types';
import type { PackCommand, PackRow } from '../src/lib/pack-promo';

const directory = await mkdtemp(join(tmpdir(), 'pack-promos-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/db.sqlite`,
  DATABASE_AUTH_TOKEN: '',
  DB_SINGLETON_ENABLED: 'true',
  NODE_ENV: 'test',
  VITE_APP_URL: 'https://example.test',
  WAFFO_ENABLED: 'true',
  WAFFO_ENVIRONMENT: 'test',
  WAFFO_MERCHANT_ID: 'MER_fixture',
  WAFFO_STORE_ID: 'STO_fixture',
  WAFFO_PRIVATE_KEY: 'fixture-not-key-material',
  WAFFO_WEBHOOK_PUBLIC_KEY: 'fixture-not-key-material',
  WAFFO_PRODUCT_IDS_MAPPING: JSON.stringify({
    starter_lifetime: 'PROD_fixture',
    pro_lifetime: 'PROD_other',
  }),
});

const schema = await import('../src/config/db/schema.sqlite');
const { db } = await import('../src/core/db');
const client = db().$client;
after(async () => {
  client.close();
  await rm(directory, { recursive: true, force: true });
});
const ddl = await generateSQLiteMigration(
  await generateSQLiteDrizzleJson({}),
  await generateSQLiteDrizzleJson(schema)
);
await client.executeMultiple(ddl.join('\n'));
const { credit, order, promotionBudget, riskRule, user } =
  await import('../src/config/db/schema');
await db()
  .insert(user)
  .values({ id: 'buyer', name: 'Buyer', email: 'buyer@example.test' });
const { WaffoProvider, WaffoCheckoutRejected } =
  await import('../src/core/payment/waffo');
const {
  createCheckout,
  reconcilePackBonusOrders,
  refundOrder,
  settleCheckoutOrder,
} = await import('../src/modules/payment/service');
const { activePackPromo, getPackPromos, savePackPromo } =
  await import('../src/modules/payment/pack-promos');

before(() => {
  // Even an unexpected path cannot reach the provider or notifications.
  globalThis.fetch = async () => {
    throw new Error('external fetch forbidden in this fixture');
  };
});
afterEach(async () => {
  await db().delete(credit);
  await db().delete(order);
  await db().delete(promotionBudget);
  await db().delete(riskRule);
});

const draft = (
  overrides: Partial<Extract<PackCommand, { action: 'create' }>['promo']> = {}
) => ({
  name: 'Pack bonus',
  start: new Date(Date.now() - 60_000).toISOString(),
  end: new Date(Date.now() + 60_000).toISOString(),
  cap: 4,
  bonuses: {
    starter_lifetime: 2,
    pro_lifetime: 0,
  },
  ...overrides,
});

test('two admin creates from the same revision claim it only once', async () => {
  const { getPackPromos, savePackPromo } =
    await import('../src/modules/payment/pack-promos');
  assert.equal((await getPackPromos()).revision, 0);
  assert.ok(
    (await getPackPromos()).products.some(({ id }) => id === 'starter_lifetime')
  );
  const changes = await Promise.allSettled(
    ['First', 'Second'].map((name) =>
      savePackPromo({ action: 'create', revision: 0, promo: draft({ name }) })
    )
  );
  assert.equal(changes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(changes.filter((x) => x.status === 'rejected').length, 1);
  const report = await getPackPromos();
  assert.equal(report.revision, 1);
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].status, 'draft');
  assert.equal(report.items[0].revision, report.revision);
  assert.equal(report.items[0].held + report.items[0].spent, 0);
});

async function makeDraft(promo = draft()) {
  const { getPackPromos, savePackPromo } =
    await import('../src/modules/payment/pack-promos');
  await savePackPromo({
    action: 'create',
    revision: (await getPackPromos()).revision,
    promo,
  });
  return (await getPackPromos()).items.at(-1)!;
}

const future = {
  start: '2035-01-01T00:00:00.000Z',
  end: '2035-01-02T00:00:00.000Z',
};

test('publish rejects overlapping campaigns and allows adjacent windows', async () => {
  const { savePackPromo, activePackPromo } =
    await import('../src/modules/payment/pack-promos');
  const first = await makeDraft(draft(future));
  await savePackPromo({
    action: 'publish',
    id: first.id,
    revision: first.revision,
  });
  assert.equal(await activePackPromo(), undefined);
  const overlapping = await makeDraft(draft(future));
  await assert.rejects(
    savePackPromo({
      action: 'publish',
      id: overlapping.id,
      revision: overlapping.revision,
    }),
    { message: 'pack_promo_overlap' }
  );
  const adjacent = await makeDraft(
    draft({ start: future.end, end: '2035-01-03T00:00:00.000Z' })
  );
  await savePackPromo({
    action: 'publish',
    id: adjacent.id,
    revision: adjacent.revision,
  });
});

test('pause and end advance the global revision without reviving an ended campaign', async () => {
  const { savePackPromo, getPackPromos } =
    await import('../src/modules/payment/pack-promos');
  const row = await makeDraft(draft(future));
  await savePackPromo({
    action: 'publish',
    id: row.id,
    revision: row.revision,
  });
  const attempts = await Promise.allSettled(
    ['pause', 'end'].map((action) =>
      savePackPromo({
        action: action as 'pause' | 'end',
        id: row.id,
        revision: row.revision + 1,
      })
    )
  );
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  let report = await getPackPromos();
  assert.equal(report.revision, row.revision + 2);
  if (report.items[0].status !== 'ended')
    await savePackPromo({
      action: 'end',
      id: row.id,
      revision: report.revision,
    });
  report = await getPackPromos();
  await assert.rejects(
    savePackPromo({ action: 'publish', id: row.id, revision: report.revision }),
    { message: 'pack_promo_invalid_transition' }
  );
  assert.equal((await getPackPromos()).items[0].status, 'ended');
});

test('a paused immutable campaign can be published again only with no active overlap', async () => {
  const row = await makeDraft(draft(future));
  await savePackPromo({
    action: 'publish',
    id: row.id,
    revision: row.revision,
  });
  await savePackPromo({
    action: 'pause',
    id: row.id,
    revision: row.revision + 1,
  });
  const other = await makeDraft(draft(future));
  await savePackPromo({
    action: 'publish',
    id: other.id,
    revision: other.revision,
  });
  await assert.rejects(
    savePackPromo({
      action: 'publish',
      id: row.id,
      revision: other.revision + 1,
    }),
    { message: 'pack_promo_overlap' }
  );
  await savePackPromo({
    action: 'end',
    id: other.id,
    revision: other.revision + 1,
  });
  await savePackPromo({
    action: 'publish',
    id: row.id,
    revision: other.revision + 2,
  });
  const resumed = (await getPackPromos()).items[0];
  assert.equal(resumed.status, 'active');
  assert.equal(resumed.id, row.id);
  assert.deepEqual(resumed.bonuses, row.bonuses);
  assert.equal(resumed.cap, row.cap);
});

async function activeFixture(
  overrides: Partial<Extract<PackCommand, { action: 'create' }>['promo']> = {}
) {
  const promo = draft(overrides);
  const row = await makeDraft(promo);
  // A directly inserted expired window is used to exercise the SQL clock guard.
  await db()
    .update(riskRule)
    .set({
      revision: 2,
      data: JSON.stringify([{ ...promo, id: row.id, status: 'active' }]),
    })
    .where(eq(riskRule.id, 'pack-promos'));
  return (await getPackPromos()).items[0];
}

const checkoutParams = (
  packPromo: PackRow
): Parameters<typeof createCheckout>[0] => ({
  userId: 'buyer',
  provider: 'waffo',
  credits: 100002,
  packPromo,
  purchaseBonus: {
    campaignId: packPromo.id,
    startsAt: packPromo.start,
    endsAt: packPromo.end,
    bonusCredits: 2,
    baseCredits: 100000,
    totalCredits: 100002,
    creditsValidDays: null,
  },
  paymentOrder: {
    productId: 'starter_lifetime',
    price: { amount: 14900, currency: 'usd' },
    type: PaymentType.ONE_TIME,
  },
});

function mockWaffo(
  t: TestContext,
  create = async () => ({}),
  lookup?: () => Promise<object>
) {
  const proto = WaffoProvider.prototype as unknown as {
    graphql(query: string, metadata: { ref?: string }): Promise<object>;
    request(path: string): Promise<object>;
  };
  t.mock.method(
    proto,
    'graphql',
    async (query: string, metadata: { ref?: string }) => {
      if (query.includes('CheckoutProduct'))
        return {
          store: {
            id: 'STO_fixture',
            products: [
              {
                id: 'PROD_fixture',
                status: 'active',
                hasProdVersion: false,
                versions: [{ isTestVersion: true, isProdVersion: false }],
                prices: [
                  {
                    currency: 'USD',
                    priceInfo: { amount: '149.00', taxCategory: 'digital' },
                  },
                ],
              },
              {
                id: 'PROD_other',
                status: 'active',
                versions: [{ isTestVersion: true, isProdVersion: false }],
                prices: [
                  {
                    currency: 'USD',
                    priceInfo: { amount: '499.00', taxCategory: 'digital' },
                  },
                ],
              },
            ],
          },
        };
      if (query.includes('CheckoutByReference'))
        return lookup
          ? lookup()
          : {
              onetimeOrders: metadata.ref
                ? [
                    {
                      id: 'ORD_fixture',
                      orderMerchantExternalId: metadata.ref,
                      status: 'canceled',
                    },
                  ]
                : [],
              subscriptionOrders: [],
            };
      throw new Error('unexpected GraphQL fixture call');
    }
  );
  return t.mock.method(proto, 'request', async (path: string) => {
    assert.equal(path, '/v1/actions/checkout/create-session');
    return {
      sessionId: 'fixture',
      checkoutUrl: 'https://checkout.waffo.ai/fixture',
      expiresAt: '2020-01-01T00:00:00.000Z',
      ...(await create()),
    };
  });
}

async function findOrder(orderNo: string): Promise<typeof order.$inferSelect> {
  const [row] = await db()
    .select()
    .from(order)
    .where(eq(order.orderNo, orderNo));
  assert.ok(row);
  return row;
}

const paidSession = (orderNo: string) => ({
  checkoutSessionId: orderNo,
  paymentStatus: PaymentStatus.SUCCESS,
  paymentResult: {},
  metadata: { waffoStoreId: 'STO_fixture', waffoEnvironment: 'test' },
  paymentInfo: {
    transactionId: `PAY_${orderNo}`,
    amount: 14900,
    currency: 'USD',
    paymentAmount: 14900,
    paymentCurrency: 'USD',
  },
});

test('checkout races for the last hold, settles once after end, and reconciles canceled holds without revival', async (t) => {
  const remote = mockWaffo(t);
  const row = await activeFixture();
  assert.equal((await activePackPromo())?.id, row.id);
  const outcome = await Promise.allSettled(
    Array.from({ length: 3 }, () => createCheckout(checkoutParams(row)))
  );
  const created = outcome.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value.checkoutInfo.sessionId] : []
  );
  assert.equal(created.length, 2);
  for (const result of outcome)
    if (result.status === 'rejected')
      assert.equal(result.reason.message, 'offer_changed');
  assert.equal(remote.mock.callCount(), 2);
  assert.equal((await getPackPromos()).items[0].held, 4);
  const [paidNo, canceledNo] = created;
  const [staleToPay, staleToCancel] = await Promise.all([
    findOrder(paidNo),
    findOrder(canceledNo),
  ]);
  await savePackPromo({ action: 'end', id: row.id, revision: row.revision });
  await Promise.all(
    [1, 2].map(() =>
      settleCheckoutOrder(staleToPay, paidSession(paidNo), 'waffo')
    )
  );
  const grants = await db()
    .select()
    .from(credit)
    .where(eq(credit.orderNo, paidNo));
  assert.equal(grants.length, 1);
  assert.equal(grants[0].credits, 100002);
  assert.deepEqual(await reconcilePackBonusOrders(), {
    checked: 1,
    errors: 0,
    nextCursor: null,
  });
  assert.deepEqual(await reconcilePackBonusOrders(), {
    checked: 0,
    errors: 0,
    nextCursor: null,
  });
  assert.equal((await findOrder(canceledNo)).status, 'failed');
  await settleCheckoutOrder(staleToCancel, paidSession(canceledNo), 'waffo');
  assert.equal((await findOrder(canceledNo)).status, 'failed');
  assert.equal(
    (await db().select().from(credit).where(eq(credit.orderNo, canceledNo)))
      .length,
    0
  );
  const { held, spent } = (await getPackPromos()).items[0];
  assert.deepEqual({ held, spent }, { held: 0, spent: 2 });
});

test('paused revision and forged checkout totals never reserve or create a provider session', async (t) => {
  const remote = mockWaffo(t);
  const row = await activeFixture();
  const params = checkoutParams(row);
  await assert.rejects(createCheckout({ ...params, credits: 100003 }), {
    message: 'offer_changed',
  });
  await assert.rejects(
    createCheckout({
      ...params,
      paymentOrder: {
        ...params.paymentOrder,
        price: { amount: 14899, currency: 'usd' },
      },
    }),
    /pricing catalog/
  );
  await savePackPromo({ action: 'pause', id: row.id, revision: row.revision });
  assert.equal(await activePackPromo(), undefined);
  await assert.rejects(createCheckout(params), { message: 'offer_changed' });
  assert.equal(remote.mock.callCount(), 0);
  assert.equal((await db().select().from(order)).length, 0);
  assert.equal((await getPackPromos()).items[0].held, 0);
});

test('checkout loses if pause commits after its active read but before its atomic claim', async (t) => {
  const remote = mockWaffo(t);
  const row = await activeFixture();
  const database = db();
  const originalBatch = database.batch.bind(database);
  let armed = true;
  t.mock.method(database, 'batch', async (statements: unknown[]) => {
    if (armed) {
      armed = false;
      await savePackPromo({
        action: 'pause',
        id: row.id,
        revision: row.revision,
      });
    }
    return originalBatch(statements);
  });
  await assert.rejects(createCheckout(checkoutParams(row)), {
    message: 'offer_changed',
  });
  assert.equal(armed, false);
  assert.equal(remote.mock.callCount(), 0);
  assert.equal((await db().select().from(order)).length, 0);
  assert.equal((await getPackPromos()).items[0].held, 0);
});

test('zero disables a catalog tier and a guest cannot acquire a configured hold', async (t) => {
  const remote = mockWaffo(t);
  const row = await activeFixture();
  const params = checkoutParams(row);
  await db().insert(user).values({
    id: 'guest-buyer',
    name: 'Guest',
    email: 'guest@example.test',
    type: 'guest',
  });
  await assert.rejects(createCheckout({ ...params, userId: 'guest-buyer' }), {
    message: 'offer_changed',
  });
  await assert.rejects(
    createCheckout({
      ...params,
      credits: 500000,
      paymentOrder: {
        ...params.paymentOrder,
        productId: 'pro_lifetime',
        price: { amount: 49900, currency: 'usd' },
      },
    }),
    { message: 'offer_changed' }
  );
  assert.equal(remote.mock.callCount(), 0);
  assert.equal((await db().select().from(order)).length, 0);
});

test('an expired SQL clock defeats a still-active application quote', async (t) => {
  const remote = mockWaffo(t);
  const now = Date.now();
  const row = await activeFixture({
    start: new Date(now - 120_000).toISOString(),
    end: new Date(now - 60_000).toISOString(),
  });
  t.mock.method(Date, 'now', () => now - 90_000);
  assert.equal((await activePackPromo())?.id, row.id);
  await assert.rejects(createCheckout(checkoutParams(row)), {
    message: 'offer_changed',
  });
  assert.equal(remote.mock.callCount(), 0);
  assert.equal((await getPackPromos()).items[0].held, 0);
});

test('manual order closure cannot bypass the promotional hold workflow', async (t) => {
  const { PATCH } = await import('../src/server/admin/handlers/orders');
  mockWaffo(t);
  const row = await activeFixture();
  const {
    checkoutInfo: { sessionId: orderNo },
  } = await createCheckout(checkoutParams(row));
  const request = new Request('https://example.test/api/admin/orders', {
    method: 'PATCH',
    body: JSON.stringify({ orderNo, status: 'failed' }),
  });
  const response = await PATCH({ request, actor: {} } as Parameters<
    typeof PATCH
  >[0]);
  assert.notEqual((await response.json()).code, 0);
  assert.equal((await findOrder(orderNo)).status, 'created');
  assert.equal((await getPackPromos()).items[0].held, 2);
});

test('confirmed provider rejection releases immediately; an ambiguous outcome keeps its hold', async (t) => {
  let attempts = 0;
  mockWaffo(t, async () => {
    if (++attempts === 1) throw new WaffoCheckoutRejected('known rejection');
    throw new Error('unknown outcome');
  });
  const row = await activeFixture();
  await assert.rejects(createCheckout(checkoutParams(row)), /known rejection/);
  assert.equal((await getPackPromos()).items[0].held, 0);
  assert.equal((await db().select().from(order))[0].status, 'failed');
  await assert.rejects(createCheckout(checkoutParams(row)), /unknown outcome/);
  assert.equal((await getPackPromos()).items[0].held, 2);
  const unresolved = await db()
    .select()
    .from(order)
    .where(eq(order.status, 'pending'));
  assert.equal(unresolved.length, 1);
});

test('a full confirmed refund claws back the frozen bonus with its base credits once', async (t) => {
  mockWaffo(t);
  t.mock.method(WaffoProvider.prototype, 'refundPayment', async () => ({
    status: RefundStatus.PENDING,
    refundId: 'TKT_fixture',
  }));
  const lookup = t.mock.method(
    WaffoProvider.prototype,
    'getRefund',
    async () => ({
      status: RefundStatus.SUCCEEDED,
      refundId: 'TKT_fixture',
      amount: 14900,
    })
  );
  const row = await activeFixture();
  const {
    checkoutInfo: { sessionId: orderNo },
  } = await createCheckout(checkoutParams(row));
  await settleCheckoutOrder(
    await findOrder(orderNo),
    paidSession(orderNo),
    'waffo'
  );
  const pending = await refundOrder({
    orderNo,
    operatorId: 'operator-fixture',
  });
  assert.equal(pending.refundStatus, RefundStatus.PENDING);
  assert.equal(pending.creditsDeducted, 0);
  const refunded = await refundOrder({
    orderNo,
    operatorId: 'operator-fixture',
  });
  assert.equal(refunded.creditsDeducted, 100002);
  assert.equal((await findOrder(orderNo)).status, 'refunded');
  assert.equal(lookup.mock.callCount(), 1);
  const { held, spent } = (await getPackPromos()).items[0];
  assert.deepEqual({ held, spent }, { held: 0, spent: 2 });
});

test('registered promotion controls require their specific admin permissions', async () => {
  const { adminOperations } = await import('../src/lib/admin-operations');
  const findOperation = (name: string) =>
    adminOperations.find((operation) => operation.name === name)!;
  const { matchPermission } = await import('../src/core/auth/rbac');
  const read = findOperation('pack_promos_read').permission;
  const write = findOperation('pack_promos_write').permission;
  assert.equal(read, 'admin.promotions.read');
  assert.equal(write, 'admin.promotions.pack.write');
  for (const permission of [
    read,
    'admin.promotions.write',
    'admin.promotions.*',
    'admin.*',
  ]) {
    assert.equal(matchPermission(write, [permission]), false);
  }
  assert.equal(matchPermission(write, [write]), true);
  assert.equal(matchPermission(write, ['*']), true);
});

test('a callback can settle before the checkout response is persisted', async (t) => {
  mockWaffo(t, async () => {
    const [pending] = await db().select().from(order);
    assert.equal(pending.status, 'pending');
    await settleCheckoutOrder(pending, paidSession(pending.orderNo), 'waffo');
    return {};
  });
  const row = await activeFixture();
  const { checkoutInfo } = await createCheckout(checkoutParams(row));
  const paid = await findOrder(checkoutInfo.sessionId);
  assert.equal(paid.status, 'paid');
  assert.ok(paid.checkoutUrl);
  assert.equal(JSON.parse(paid.checkoutInfo).purchaseBonus.bonusCredits, 2);
  const { held, spent } = (await getPackPromos()).items[0];
  assert.deepEqual({ held, spent }, { held: 0, spent: 2 });
});

test('a missing pool rolls back payment settlement and the credit grant', async (t) => {
  mockWaffo(t);
  const row = await activeFixture();
  const { checkoutInfo } = await createCheckout(checkoutParams(row));
  const pending = await findOrder(checkoutInfo.sessionId);
  await db().delete(promotionBudget);
  await assert.rejects(
    settleCheckoutOrder(pending, paidSession(pending.orderNo), 'waffo'),
    { message: 'bonus_hold_mismatch' }
  );
  assert.equal((await findOrder(pending.orderNo)).status, 'created');
  assert.equal((await db().select().from(credit)).length, 0);
});

test('an active catalog bonus takes precedence over a dynamic offer', async () => {
  const { getDynamicPackOffer } =
    await import('../src/modules/payment/pack-promos');
  const { checkoutCreditTerms, getPricingProduct } =
    await import('../src/config/pricing');
  const row = await activeFixture();
  const product = getPricingProduct('starter_lifetime')!;
  const staticProduct = {
    ...product,
    purchaseBonus: {
      campaignId: 'catalog-offer',
      startsAt: row.start,
      endsAt: row.end,
      bonusCredits: 5,
    },
  };
  assert.equal(getDynamicPackOffer(product, row, Date.now())?.bonusCredits, 2);
  assert.equal(getDynamicPackOffer(staticProduct, row, Date.now()), undefined);
  assert.equal(
    checkoutCreditTerms(staticProduct).purchaseBonus?.bonusCredits,
    5
  );
});

test('public offers expose the purchase terms and stale or ineligible quotes conflict', async () => {
  const { listPackOffers, resolvePackCheckoutTerms } =
    await import('../src/server/payment/pack-offers');
  const { getPricingProduct } = await import('../src/config/pricing');
  const { packCheckoutQuote } = await import('../src/lib/pack-promo');
  const row = await activeFixture();
  const product = getPricingProduct('starter_lifetime')!;
  const [offer] = await listPackOffers();
  assert.deepEqual(offer, {
    productId: product.productId,
    provider: 'waffo',
    campaignId: row.id,
    bonusCredits: 2,
    totalCredits: 100002,
    endsAt: row.end,
    creditsValidDays: null,
  });
  const quote = packCheckoutQuote(offer, 'waffo');
  assert.equal(
    (await resolvePackCheckoutTerms(product, 'waffo', true, quote)).credits,
    100002
  );
  assert.equal(
    (await resolvePackCheckoutTerms(product, 'stripe', true)).credits,
    100000
  );
  await assert.rejects(
    resolvePackCheckoutTerms(product, 'waffo', false, quote),
    {
      message: 'offer_changed',
    }
  );
  await savePackPromo({ action: 'pause', id: row.id, revision: row.revision });
  assert.deepEqual(await listPackOffers(), []);
  await assert.rejects(
    resolvePackCheckoutTerms(product, 'waffo', true, quote),
    {
      message: 'offer_changed',
    }
  );
});
