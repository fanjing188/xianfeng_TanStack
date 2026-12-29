import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { eq } from 'drizzle-orm';

// Isolated SQLite DB; no application modules load before the env is set.
const directory = await mkdtemp(
  join(tmpdir(), 'xianfeng-tanstack-guards-test-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  AUTH_SECRET: 'isolated-guards-test-secret-not-a-real-credential',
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
const { settleCheckoutOrder } = await import('../src/modules/payment/service');
const { assertEndpointSecretsResupplied } =
  await import('../src/modules/config/service');
const { enforceMinIntervalRateLimit } = await import('../src/lib/rate-limit');
const { PATCH: patchOrder } =
  await import('../src/server/admin/handlers/orders');
const { isValidEmbedSetting } = await import('../src/lib/embed-ids');

before(async () => {
  await db()
    .insert(schema.user)
    .values({ id: 'u1', name: 'A', email: 'a@example.test' });
});
after(async () => {
  db().$client.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
});

async function createdOrder(orderNo: string, provider: string, amount: number) {
  await db().insert(schema.order).values({
    id: orderNo,
    orderNo,
    userId: 'u1',
    status: 'created',
    amount,
    currency: 'cny',
    paymentProvider: provider,
    paymentSessionId: orderNo,
    checkoutInfo: '{}',
    paymentType: 'one-time',
    creditsAmount: 100,
  });
  const [row] = await db()
    .select()
    .from(schema.order)
    .where(eq(schema.order.orderNo, orderNo));
  return row;
}
const success = (orderNo: string, amount: number) => ({
  paymentStatus: 'paid',
  paymentInfo: { amount, transactionId: `T-${orderNo}` },
  paymentResult: { out_trade_no: orderNo },
});

test('a CNY notification whose amount differs from the order is refused and grants nothing', async () => {
  const order = await createdOrder('ORD-MISMATCH', 'alipay', 9900);
  await assert.rejects(
    settleCheckoutOrder(order, success('ORD-MISMATCH', 1), 'alipay'),
    /does not match/
  );
  const [row] = await db()
    .select()
    .from(schema.order)
    .where(eq(schema.order.orderNo, 'ORD-MISMATCH'));
  assert.equal(row.status, 'created');
  const credits = await db()
    .select()
    .from(schema.credit)
    .where(eq(schema.credit.userId, 'u1'));
  assert.equal(credits.length, 0);
});

test('a matching CNY notification settles the order', async () => {
  const order = await createdOrder('ORD-MATCH', 'wechat', 9900);
  await settleCheckoutOrder(order, success('ORD-MATCH', 9900), 'wechat');
  const [row] = await db()
    .select()
    .from(schema.order)
    .where(eq(schema.order.orderNo, 'ORD-MATCH'));
  assert.equal(row.status, 'paid');
});

test('re-pointing an endpoint requires re-entering its saved secret', () => {
  const saved = {
    openai_base_url: 'https://api.openai.com/v1',
    openai_api_key: 'sk-saved',
  };
  assert.throws(
    () =>
      assertEndpointSecretsResupplied(
        { openai_base_url: 'https://evil.example' },
        saved
      ),
    /re-entering openai_api_key/
  );
  assert.throws(
    () =>
      assertEndpointSecretsResupplied(
        {
          openai_base_url: 'https://evil.example',
          openai_api_key: '••••••••aved',
        },
        saved
      ),
    /re-entering/
  );
  assert.doesNotThrow(() =>
    assertEndpointSecretsResupplied(
      { openai_base_url: 'https://evil.example', openai_api_key: 'sk-new' },
      saved
    )
  );
  assert.doesNotThrow(
    () =>
      assertEndpointSecretsResupplied(
        { openai_base_url: 'https://api.openai.com/v1/' },
        saved
      ),
    'unchanged (trailing slash) is fine'
  );
  assert.doesNotThrow(
    () =>
      assertEndpointSecretsResupplied(
        { openai_base_url: 'https://other.example' },
        { openai_base_url: '' }
      ),
    'no saved secret to leak'
  );
  assert.throws(
    () =>
      assertEndpointSecretsResupplied(
        { telegram_api_base: 'https://evil.example' },
        { telegram_bot_token: '123:abc' }
      ),
    /telegram_bot_token/
  );
  assert.throws(
    () =>
      assertEndpointSecretsResupplied(
        { notify_webhook_url: 'https://evil.example/hook' },
        {
          notify_webhook_url: 'https://ok.example/hook',
          notify_webhook_token: 't',
        }
      ),
    /notify_webhook_token/
  );
});

test('rate limiting ignores cookies and keys authenticated callers by user', () => {
  const req = (cookie: string, ip = '203.0.113.9') =>
    new Request('http://localhost/api/x', {
      method: 'POST',
      headers: { cookie, 'x-forwarded-for': ip },
    });
  assert.equal(
    enforceMinIntervalRateLimit(req('a=1'), {
      intervalMs: 60_000,
      keyPrefix: 't1',
    }),
    null
  );
  assert.equal(
    enforceMinIntervalRateLimit(req('a=2'), {
      intervalMs: 60_000,
      keyPrefix: 't1',
    })?.status,
    429,
    'a new cookie is not a new bucket'
  );
  assert.equal(
    enforceMinIntervalRateLimit(req('', '198.51.100.1'), {
      intervalMs: 60_000,
      keyPrefix: 't2',
      extraKey: 'u1',
    }),
    null
  );
  assert.equal(
    enforceMinIntervalRateLimit(req('', '198.51.100.2'), {
      intervalMs: 60_000,
      keyPrefix: 't2',
      extraKey: 'u1',
    })?.status,
    429,
    'a new IP is not a new bucket for the same user'
  );
});

test('the admin order edit can only close unpaid orders', async () => {
  const edit = async (orderNo: string, status: string) => {
    const res = await patchOrder({
      request: new Request('http://localhost/api/admin/orders', {
        method: 'PATCH',
        body: JSON.stringify({ orderNo, status, description: 'note' }),
      }),
      actor: {},
    } as any);
    return (await res.json()).code;
  };
  const paidOrder = await createdOrder('ORD-EDIT-PAID', 'stripe', 500);
  await db()
    .update(schema.order)
    .set({ status: 'paid' })
    .where(eq(schema.order.id, paidOrder.id));
  assert.notEqual(
    await edit('ORD-EDIT-PAID', 'pending'),
    0,
    'paid → pending refused'
  );
  assert.notEqual(
    await edit('ORD-EDIT-PAID', 'refunded'),
    0,
    'paid → refunded refused'
  );
  assert.equal(
    await edit('ORD-EDIT-PAID', 'paid'),
    0,
    'unchanged status with other edits is fine'
  );
  await createdOrder('ORD-EDIT-OPEN', 'stripe', 500);
  assert.notEqual(
    await edit('ORD-EDIT-OPEN', 'paid'),
    0,
    'created → paid refused'
  );
  assert.equal(
    await edit('ORD-EDIT-OPEN', 'failed'),
    0,
    'created → failed allowed'
  );
  const [row] = await db()
    .select()
    .from(schema.order)
    .where(eq(schema.order.orderNo, 'ORD-EDIT-PAID'));
  assert.equal(row.status, 'paid');
});

test('the Plausible script must come from plausible.io or a deployment-listed host', () => {
  assert.equal(
    isValidEmbedSetting('plausible_src', 'https://plausible.io/js/pa-abc.js'),
    true
  );
  assert.equal(
    isValidEmbedSetting('plausible_src', 'https://evil.example/x.js'),
    false
  );
  assert.equal(
    isValidEmbedSetting(
      'plausible_src',
      'https://plausible.io.evil.example/x.js'
    ),
    false
  );
  assert.equal(
    isValidEmbedSetting('plausible_src', 'http://plausible.io/js/script.js'),
    false
  );
  assert.equal(isValidEmbedSetting('plausible_src', '/js/script.js'), true);
  for (const src of [
    '//evil.example/x.js',
    '/\\evil.example/x.js',
    '/\\/evil.example/x.js',
  ])
    assert.equal(isValidEmbedSetting('plausible_src', src), false, src);
  // Runtime server env, and the older build-time name, both count.
  for (const name of [
    'PLAUSIBLE_SCRIPT_HOSTS',
    'VITE_PLAUSIBLE_SCRIPT_HOSTS',
  ]) {
    process.env[name] = 'other.example, Stats.Example.com';
    assert.equal(
      isValidEmbedSetting(
        'plausible_src',
        'https://stats.example.com/js/script.js'
      ),
      true,
      name
    );
    delete process.env[name];
  }
  assert.equal(
    isValidEmbedSetting(
      'plausible_src',
      'https://stats.example.com/js/script.js'
    ),
    false
  );
  (globalThis as any).__CF_ENV__ = {
    PLAUSIBLE_SCRIPT_HOSTS: 'stats.example.com',
  };
  assert.equal(
    isValidEmbedSetting(
      'plausible_src',
      'https://stats.example.com/js/script.js'
    ),
    true
  );
  delete (globalThis as any).__CF_ENV__;
});

test('catalog bonus is time-limited and frozen for verified concurrent settlement', async (t) => {
  const { checkoutCreditTerms, pricingCatalog } =
    await import('../src/config/pricing');
  const rule = {
    campaignId: 'seasonal',
    startsAt: '2026-12-01T00:00:00Z',
    endsAt: '2026-12-20T00:00:00Z',
    bonusCredits: 5,
  };
  const product = {
    ...pricingCatalog.starter_lifetime,
    credits: 10,
    creditsValidDays: 12,
    purchaseBonus: rule,
  };
  const start = Date.parse(rule.startsAt);
  const end = Date.parse(rule.endsAt);
  assert.equal(checkoutCreditTerms(product, start - 1).credits, 10);
  assert.equal(checkoutCreditTerms(product, end).credits, 10);
  assert.throws(() =>
    checkoutCreditTerms(
      { ...pricingCatalog.pro_monthly, purchaseBonus: rule },
      start
    )
  );
  assert.throws(() =>
    checkoutCreditTerms(
      { ...product, purchaseBonus: { ...rule, bonusCredits: -1 } },
      start
    )
  );
  const terms = checkoutCreditTerms(product, start);
  assert.deepEqual(terms.purchaseBonus, {
    ...rule,
    baseCredits: 10,
    totalCredits: 15,
    creditsValidDays: 12,
  });
  const { PaymentManager } = await import('../src/core/payment');
  const { createCheckout } = await import('../src/modules/payment/service');
  t.mock.method(PaymentManager.prototype, 'createPayment', async () => ({
    provider: 'alipay',
    checkoutParams: {},
    checkoutInfo: {
      sessionId: 'bonus-session',
      checkoutUrl: 'https://example.test/pay',
    },
    checkoutResult: {},
    metadata: {},
  }));
  await createCheckout({
    userId: 'u1',
    provider: 'alipay',
    ...terms,
    paymentLanding: {
      path: '/pricing',
      channel: 'paid',
      utmSource: 'google',
      utmMedium: 'cpc',
    },
    paymentOrder: {
      productId: product.productId,
      type: product.type,
      price: { amount: 9900, currency: 'cny' },
    },
  });
  const [snapshot] = await db()
    .select()
    .from(schema.order)
    .where(eq(schema.order.paymentSessionId, 'bonus-session'));
  assert.deepEqual(
    JSON.parse(snapshot.checkoutInfo).purchaseBonus,
    terms.purchaseBonus
  );
  const { paymentCheckoutEvidence } =
    await import('../src/lib/payment-attribution');
  assert.deepEqual(
    paymentCheckoutEvidence(snapshot.paymentProvider, snapshot.checkoutInfo),
    {
      landing: {
        path: '/pricing',
        channel: 'paid',
        utmSource: 'google',
        utmMedium: 'cpc',
      },
    }
  );
  assert.equal(snapshot.creditsValidDays, 12);
  assert.equal(snapshot.creditsAmount, 15);
  const settle = (amount: number) =>
    settleCheckoutOrder(snapshot, success(snapshot.orderNo, amount), 'alipay');
  await assert.rejects(settle(1), /does not match/);
  const race = await Promise.allSettled([settle(9900), settle(9900)]);
  assert.ok(race.some((result) => result.status === 'fulfilled'));
  for (const result of race)
    if (result.status === 'rejected')
      assert.match(
        String(result.reason?.cause ?? result.reason),
        /SQLITE_BUSY|locked/i
      );
  await settle(9900);
  const [settled] = await db()
    .select({ checkoutInfo: schema.order.checkoutInfo })
    .from(schema.order)
    .where(eq(schema.order.id, snapshot.id));
  assert.equal(settled.checkoutInfo, snapshot.checkoutInfo);
  const grants = await db()
    .select()
    .from(schema.credit)
    .where(eq(schema.credit.orderNo, snapshot.orderNo));
  assert.equal(grants.length, 1);
  assert.equal(grants[0].credits, 15);
  assert.equal(grants[0].transactionNo, `grant_${snapshot.orderNo}`);
  assert.ok(grants[0].expiresAt);
});

test('An explicit checkout channel cannot switch providers or reuse a disabled one', async () => {
  const { PaymentManager } = await import('../src/core/payment');

  const manager = new PaymentManager();
  const selected = { name: 'stripe' } as Parameters<
    typeof manager.addProvider
  >[0];
  manager.addProvider(selected, true);
  assert.equal(manager.getProvider('stripe'), selected);
  assert.equal(manager.getDefaultProvider(), selected);
  assert.equal(manager.getProvider('paypal'), undefined);

  assert.equal(manager.getProvider(''), undefined);
  for (const provider of ['', 'paypal'])
    await assert.rejects(
      manager.getPaymentSession({ provider, sessionId: 'test' }),
      /not found/
    );
});
test('Account switches disable matching APIs and can be restored without changing entitlement', async (t) => {
  const { saveConfigs } = await import('../src/modules/config/service');
  const { getAuth } = await import('../src/core/auth');
  const { capabilities } = await import('../src/product/capabilities');
  const session = t.mock.method(
    getAuth().api,
    'getSession',
    async () => ({ user: { id: 'u1' } }) as unknown
  );
  const cases = [
    [
      'credits_enabled',
      (await import('../src/routes/api/user/credits')).Route,
      'GET',
    ],
    [
      'payments_enabled',
      (await import('../src/routes/api/user/orders')).Route,
      'GET',
    ],
    [
      'billing_enabled',
      (await import('../src/routes/api/user/subscriptions/index')).Route,
      'GET',
    ],
    [
      'billing_enabled',
      (await import('../src/routes/api/user/subscriptions/current')).Route,
      'GET',
    ],
    [
      'billing_enabled',
      (await import('../src/routes/api/user/subscriptions/cancel')).Route,
      'POST',
    ],
  ] as const;
  for (const [key, route, method] of cases) {
    const invoke = () =>
      (route.options as any).server.handlers[method]({
        request: new Request('http://localhost:3000/api/user', {
          method,
          headers: { origin: 'http://localhost:3000' },
        }),
      });
    await saveConfigs({ [key]: 'false' });
    const before = session.mock.callCount();
    const hidden = await invoke();
    assert.equal(hidden.status, 404, key);
    assert.equal(session.mock.callCount(), before);
    await saveConfigs({ [key]: 'true' });
    const enabled = await invoke();
    const available =
      key === 'credits_enabled' ? capabilities.credits : capabilities.billing;
    assert.equal(enabled.status, available ? 200 : 404);
    if (available) {
      const json = await enabled.json();
      if (method === 'POST')
        assert.equal(json.message, 'subscriptionNo is required');
      else assert.equal(json.code, 0, key);
    }
  }
});

test('cancellation requires same origin, throttles IP and owner, and returns only status', async (t) => {
  const { Route } = await import('../src/routes/api/user/subscriptions/cancel');
  const { getAuth } = await import('../src/core/auth');
  const origin = 'http://localhost:3000';
  const owner = 'cancel-owner';
  const subscriptionNo = 'fixture-cancel';
  await db()
    .insert(schema.user)
    .values({ id: owner, name: 'Test', email: 'cancel@example.test' });
  await db().insert(schema.subscription).values({
    id: subscriptionNo,
    userId: owner,
    subscriptionNo,
    status: 'canceled',
    paymentProvider: 'fixture',
    subscriptionId: 'private-provider-id',
    subscriptionResult: 'private-provider-response',
  });
  let signedIn: string | undefined;
  const session = t.mock.method(getAuth().api, 'getSession', async () =>
    signedIn ? { user: { id: signedIn } } : null
  );
  const post = (
    ip: string,
    from: string | null = origin,
    number = subscriptionNo
  ) =>
    (Route.options as any).server.handlers.POST({
      request: new Request(origin + '/api/user/subscriptions/cancel', {
        method: 'POST',
        headers: {
          ...(from && { origin: from }),
          'x-real-ip': ip,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ subscriptionNo: number, userId: owner }),
      }),
    });
  assert.equal((await post('192.0.2.40', 'https://other.test')).status, 403);
  assert.equal((await post('192.0.2.40', null)).status, 403);
  assert.equal(session.mock.callCount(), 0);
  assert.equal((await post('192.0.2.40')).status, 401);
  assert.equal((await post('192.0.2.40')).status, 429);
  assert.equal(session.mock.callCount(), 1);
  for (const [index, value] of [' ', 'x'.repeat(257)].entries()) {
    signedIn = 'invalid-' + index;
    const rejected = await (
      await post('192.0.2.' + (50 + index), origin, value)
    ).json();
    assert.equal(rejected.message, 'subscriptionNo is required');
  }
  signedIn = 'other-account';
  const other = await (await post('192.0.2.41')).json();
  assert.equal(other.code, -1);
  assert.doesNotMatch(
    JSON.stringify(other),
    /private-provider|Forbidden|Subscription not found/
  );
  signedIn = owner;
  const result = await (await post('192.0.2.42')).json();
  assert.equal(result.code, 0);
  assert.deepEqual(result.data, { status: 'canceled' });
  assert.equal((await post('192.0.2.43')).status, 429);
});

test('email verification throttles a signed-in user across IP changes', async (t) => {
  const { Route } = await import('../src/routes/api/user/is-email-verified');
  const { getAuth } = await import('../src/core/auth');
  t.mock.method(getAuth().api, 'getSession', async () => ({
    user: { id: 'u1' },
  }));
  const read = (ip: string) =>
    (Route.options as any).server.handlers.POST({
      request: new Request('http://localhost:3000/api/user/is-email-verified', {
        method: 'POST',
        headers: { 'x-real-ip': ip },
      }),
    });
  assert.equal((await read('192.0.2.200')).status, 200);
  assert.equal((await read('192.0.2.201')).status, 429);
});
