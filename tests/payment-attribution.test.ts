import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { DatabaseSync } from 'node:sqlite';

import {
  paymentLandingFields,
  summarizePaymentAttribution,
  type PaymentAttributionOrder,
} from '../src/lib/payment-attribution';
import {
  capturePaymentLandingCookie,
  paymentLandingFromCookie,
} from '../src/server/payment-landing-cookie';

const from = new Date('2026-12-12T00:00:00Z');
const to = new Date('2026-12-19T00:00:00Z');
const paid = new Date('2026-12-15T12:00:00Z');
const order = (
  overrides: Partial<PaymentAttributionOrder> = {}
): PaymentAttributionOrder => ({
  createdAt: new Date('2026-12-15T10:00:00Z'),
  paidAt: paid,
  refundedAt: null,
  status: 'paid',
  currency: 'usd',
  amount: 1200,
  paymentCurrency: null,
  paymentAmount: null,
  refundAmount: null,
  paymentType: 'one-time',
  paymentInterval: null,
  paymentProvider: 'stripe',
  checkoutInfo: null,
  signupSource: null,
  signupMedium: null,
  signupReferrer: null,
  ...overrides,
});

test('recognizes payments and completed refunds in separate half-open windows by actual currency', () => {
  const report = summarizePaymentAttribution('7d', from, to, [
    order({ paidAt: from, paymentAmount: 0 }),
    order({ paymentAmount: 900, status: 'refunding' }),
    order({ paidAt: to }),
    order({ status: 'pending' }),
    order({
      paidAt: new Date('2026-12-01T10:00:00Z'),
      paymentCurrency: 'CNY',
      status: 'refunded',
      refundedAt: paid,
      refundAmount: 200,
    }),
    order({ status: 'refunded', refundedAt: to, refundAmount: 100 }),
  ]);
  assert.deepEqual(report.totals, [
    {
      currency: 'cny',
      paidOrders: 0,
      refundOrders: 1,
      gross: 0,
      refunded: 200,
      net: -200,
    },
    {
      currency: 'usd',
      paidOrders: 3,
      refundOrders: 0,
      gross: 2100,
      refunded: 0,
      net: 2100,
    },
  ]);
});

const nav = (path: string, headers: Record<string, string> = {}) =>
  new Request(`https://site.example${path}`, {
    headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', ...headers },
  });
const html = () =>
  new Response(null, { headers: { 'content-type': 'text/html' } });

const signing = {
  secret: 'fixture-only-cookie-signing-key',
  now: paid.getTime(),
};

test('never accepts an unsigned v1 landing as order evidence', () => {
  const old = `payment_landing_v1=${encodeURIComponent(
    JSON.stringify({
      path: '/pricing',
      channel: 'paid',
      utmSource: 'google',
      utmMedium: 'cpc',
    })
  )}`;
  assert.deepEqual(
    paymentLandingFields(paymentLandingFromCookie(old, signing)),
    {}
  );
});

test('accepts signed first touch only with the signing key and within its 30-day lifetime', () => {
  const setCookie = capturePaymentLandingCookie(
    nav('/pricing'),
    html(),
    '',
    signing
  );
  assert.ok(setCookie);
  assert.match(setCookie, /; Max-Age=2592000; /);
  const cookie = setCookie.split(';')[0]!;
  const lifetime = 30 * 24 * 60 * 60 * 1000;
  assert.equal(paymentLandingFromCookie(cookie, signing)?.path, '/pricing');
  assert.equal(
    paymentLandingFromCookie(cookie, {
      ...signing,
      now: signing.now + lifetime - 1,
    })?.path,
    '/pricing'
  );
  for (const options of [
    { ...signing, secret: '' },
    { ...signing, secret: 'another-fixture-only-key' },
    { ...signing, now: signing.now - 1 },
    { ...signing, now: signing.now + lifetime },
  ])
    assert.deepEqual(
      paymentLandingFields(paymentLandingFromCookie(cookie, options)),
      {}
    );
  assert.equal(
    capturePaymentLandingCookie(nav('/pricing'), html(), '', {
      ...signing,
      secret: '',
    }),
    undefined
  );
  assert.ok(
    capturePaymentLandingCookie(nav('/pricing', { cookie }), html(), '', {
      ...signing,
      now: signing.now + lifetime,
    })
  );
});

test('captures a private first landing cookie only on successful public document arrivals', () => {
  const cookie = capturePaymentLandingCookie(
    nav('/zh/blog/?utm_source=Google&utm_medium=CPC&email=secret@example.net'),
    html(),
    '',
    signing
  );
  assert.match(cookie ?? '', /; HttpOnly; Secure$/);
  assert.doesNotMatch(cookie ?? '', /email|secret/);
  const first = cookie!.split(';')[0];
  assert.deepEqual(paymentLandingFromCookie(first, signing), {
    path: '/blog',
    channel: 'paid',
    utmSource: 'google',
    utmMedium: 'cpc',
  });
  const localOrder = {
    waffo: { environment: 'prod', storeId: 'existing' },
    ...paymentLandingFields(paymentLandingFromCookie(first, signing)),
  };
  assert.equal(localOrder.waffo.storeId, 'existing');
  assert.equal(localOrder.paymentAttributionV2?.path, '/blog');
  assert.deepEqual(paymentLandingFields(undefined), {});
  for (const req of [
    nav('/pricing', { cookie: first }),
    nav('/pricing', { referer: 'https://site.example/any-page' }),
    nav('/pricing', { 'sec-fetch-mode': 'cors' }),
    nav('/pricing', { 'sec-purpose': 'prefetch' }),
    nav('/settings'),
    nav('/unknown/private@example.net'),
  ])
    assert.equal(
      capturePaymentLandingCookie(req, html(), '', signing),
      undefined
    );
  assert.equal(
    capturePaymentLandingCookie(
      nav('/pricing'),
      new Response(null, { status: 404 }),
      '',
      signing
    ),
    undefined
  );
  const [payload, mac] = first.slice(first.indexOf('=') + 1).split('.');
  const altered = Buffer.from(
    Buffer.from(payload!, 'base64url').toString().replace('/blog', '/pricing')
  ).toString('base64url');
  assert.notEqual(altered, payload);
  assert.equal(
    paymentLandingFromCookie(`payment_landing_v2=${altered}.${mac}`, signing),
    undefined
  );
});

test('declined analytics prevents capturing or using landing evidence', () => {
  const setCookie = capturePaymentLandingCookie(
    nav('/pricing'),
    html(),
    '',
    signing
  );
  assert.ok(setCookie);
  const cookie = `${setCookie.split(';')[0]}; cookie_consent=rejected`;
  assert.equal(paymentLandingFromCookie(cookie, signing), undefined);
  assert.equal(
    capturePaymentLandingCookie(
      nav('/pricing', { cookie: 'cookie_consent=rejected' }),
      html(),
      '',
      signing
    ),
    undefined
  );
});

test('reports page evidence separately from historical signup tags and sanitizes stored data', () => {
  const report = summarizePaymentAttribution(
    '7d',
    from,
    to,
    [
      order({
        checkoutInfo: JSON.stringify({
          checkoutUrl: 'private@example.com',
          paymentAttributionV2: {
            path: '/pricing',
            channel: 'paid',
            utmSource: 'reddit',
            utmMedium: 'cpc',
          },
        }),
        signupSource: 'google',
        signupMedium: 'organic',
      }),
      order({ signupSource: 'google', signupMedium: 'organic' }),
      order({
        checkoutInfo: JSON.stringify({
          paymentAttributionV1: {
            path: '/pricing',
            channel: 'unattributed',
            utmSource: null,
            utmMedium: null,
          },
        }),
      }),
      order({
        signupSource: 'bad@example.com',
        signupMedium: 'Alice Smith',
        signupReferrer: 'https://custom.example/secret',
      }),
      order({
        checkoutInfo: '{not-json',
        signupReferrer: 'https://site.example/private-path',
      }),
    ],
    ['site.example']
  );
  assert.deepEqual(
    report.byLanding.map(({ path, paidOrders }) => [path, paidOrders]),
    [
      [null, 4],
      ['/pricing', 1],
    ]
  );
  assert.deepEqual(
    report.byChannel.map(({ channel, utmSource, utmMedium, evidence }) => [
      channel,
      utmSource,
      utmMedium,
      evidence,
    ]),
    [
      ['organic', 'google', 'organic', 'signup'],
      ['other_utm', null, null, 'signup'],
      ['paid', 'reddit', 'cpc', 'landing'],
      ['unattributed', null, null, 'none'],
    ]
  );
  assert.doesNotMatch(JSON.stringify(report), /example|private|Alice|secret/);
});

test('groups by recorded billing interval and only measures valid non-renewal checkout latency', () => {
  const report = summarizePaymentAttribution('7d', from, to, [
    order(),
    order({ paymentType: 'subscription', paymentInterval: 'month' }),
    order({ paymentType: 'renew', paymentInterval: 'month' }),
    order({
      paymentType: 'subscription',
      paymentInterval: null,
      createdAt: to,
    }),
  ]);
  assert.deepEqual(
    report.byCycle.map(
      ({
        cycle,
        paidOrders,
        renewals,
        checkoutSamples,
        meanCheckoutToPaidMs,
      }) => [cycle, paidOrders, renewals, checkoutSamples, meanCheckoutToPaidMs]
    ),
    [
      ['month', 2, 1, 1, 7200000],
      ['one-time', 1, 0, 1, 7200000],
      ['unknown', 1, 0, 0, null],
    ]
  );
});

test('does not add unidentified currencies together', () => {
  const report = summarizePaymentAttribution('7d', from, to, [
    order({ currency: '', amount: 130 }),
    order({ currency: 'unexpected', amount: 409 }),
  ]);
  assert.deepEqual(report.totals, [
    {
      currency: null,
      paidOrders: 2,
      refundOrders: 0,
      gross: null,
      refunded: null,
      net: null,
    },
  ]);
});

test('excludes known Waffo test orders even when they have paid and refunded timestamps', () => {
  const report = summarizePaymentAttribution('7d', from, to, [
    order({
      paymentProvider: 'waffo',
      checkoutInfo: '{"waffo":{"environment":"test"}}',
      status: 'refunded',
      refundedAt: paid,
      refundAmount: 1200,
    }),
    order({
      paymentProvider: 'waffo',
      checkoutInfo: '{"waffo":{"environment":"prod"}}',
    }),
  ]);
  assert.deepEqual(report.totals, [
    {
      currency: 'usd',
      paidOrders: 1,
      refundOrders: 0,
      gross: 1200,
      refunded: 0,
      net: 1200,
    },
  ]);
});

test('reads both windows in one query, excluding soft-deleted orders and service accounts', async () => {
  const { selectPaymentAttributionOrders } =
    await import('../src/modules/analytics/attribution');
  // Read-only CTE fixtures: no DB writes or setup, and no connection to the app database.
  const memory = new DatabaseSync(':memory:');
  try {
    const fixture = `with
      "user"(id, type, utm_source, utm_medium, referrer) as (
        values ('u', 'user', 'google', 'cpc', ''), ('bot', 'api', 'bing', 'cpc', '')
      ),
      "order"(user_id, status, created_at, paid_at, refunded_at, deleted_at, currency, amount,
        payment_currency, payment_amount, refund_amount, payment_type, payment_interval, payment_provider, checkout_info) as (
        values
          ('u','paid',${from.getTime()},${from.getTime()},null,null,'usd',700,null,null,null,'one-time',null,'waffo','{}'),
          ('u','refunded',0,0,${from.getTime()},null,'cny',800,null,null,250,'one-time',null,'waffo','{}'),
          ('u','paid',0,${to.getTime()},null,null,'usd',200,null,null,null,'one-time',null,'waffo','{}'),
          ('u','paid',0,${from.getTime()},null,1,'usd',400,null,null,null,'one-time',null,'waffo','{}'),
          ('bot','paid',0,${from.getTime()},null,null,'usd',900,null,null,null,'one-time',null,'waffo','{}'),
          ('u','pending',0,${from.getTime()},null,null,'usd',500,null,null,null,'one-time',null,'waffo','{}')
      )`;
    let reads = 0;
    const conn = drizzle(async (query, parameters) => {
      reads++;
      return {
        rows: memory
          .prepare(`${fixture} ${query}`)
          .all(...parameters)
          .map(Object.values),
      };
    });
    const [rows, secondRead] = await Promise.all([
      selectPaymentAttributionOrders(conn, from, to),
      selectPaymentAttributionOrders(conn, from, to),
    ]);
    assert.equal(reads, 2);
    assert.deepEqual(rows, secondRead);
    const report = summarizePaymentAttribution('7d', from, to, rows);
    assert.deepEqual(
      report.totals.map(({ currency, net }) => [currency, net]),
      [
        ['cny', -250],
        ['usd', 700],
      ]
    );
    assert.equal(report.byChannel[0]?.utmSource, 'google');
  } finally {
    memory.close();
  }
});

test('daily payment counts use UTC buckets and exact landing evidence', async (context) => {
  const { envConfigs } = await import('../src/config');
  const { db } = await import('../src/core/db');
  const { getDailyPaymentCounts } =
    await import('../src/modules/analytics/attribution');
  context.mock.timers.enable({ apis: ['Date'], now: to });
  const original = { ...envConfigs };
  Object.assign(envConfigs, {
    database_provider: 'sqlite',
    database_url: 'file::memory:',
    database_auth_token: '',
  });
  const client = db().$client;
  try {
    await client.executeMultiple(`
      create table "user" (id text, type text);
      create table "order" (user_id text, status text, deleted_at integer,
        paid_at integer, payment_provider text, checkout_info text);
      insert into "user" values ('u','user'),('agent','api'),('guest','guest');
      insert into "order" values
        ('u','paid',null,${paid.getTime()},'stripe','{"paymentAttributionV2":{"path":"/pricing","channel":"paid","utmSource":"google","utmMedium":"cpc"}}'),
        ('guest','paid',null,${paid.getTime()},'waffo','{"waffo":{"environment":"prod"}}'),
        ('u','paid',null,${paid.getTime()},'waffo','{"waffo":{"environment":"test"}}'),
        ('u','pending',null,${paid.getTime()},'stripe','{}'),
        ('u','paid',1,${paid.getTime()},'stripe','{}'),
        ('agent','paid',null,${paid.getTime()},'stripe','{}');
    `);
    assert.deepEqual((await getDailyPaymentCounts({ range: '7d' })).points, [
      { bucket: '2026-12-15', paidOrders: 2 },
    ]);
    assert.deepEqual(
      (
        await getDailyPaymentCounts({
          range: '7d',
          granularity: 'hour',
          group: '/pricing',
        })
      ).points,
      [{ bucket: '2026-12-15T12:00:00.000Z', paidOrders: 1 }]
    );
    assert.deepEqual(
      (await getDailyPaymentCounts({ range: '7d', group: '/' })).points,
      []
    );
  } finally {
    client.close();
    Object.assign(envConfigs, original);
  }
});

test('optional payment views keep the shared read permission and validate range and path', async () => {
  const { adminOperations } = await import('../src/lib/admin-operations');
  const report = adminOperations.find(
    ({ name }) => name === 'analytics_report'
  );
  assert.ok(report);
  assert.equal(report.permission, 'admin.payments.read');
  for (const query of [
    { compare: 'false', from: from.toISOString(), to: to.toISOString() },
    { view: 'attribution', range: '30d' },
    { view: 'revenue' },
    {
      view: 'daily_payments',
      range: '7d',
      granularity: 'hour',
      group: '/pricing',
    },
    { view: 'daily_payments', range: '90d' },
  ]) {
    assert.equal(report.schema.safeParse(query).success, true);
  }
  for (const query of [
    { range: '7d' },
    { view: 'revenue', compare: false },
    { view: 'attribution', range: '90d' },
    { view: 'daily_payments', group: '/settings' },
    { view: 'daily_payments', range: '24h', granularity: 'day' },
  ]) {
    assert.equal(report.schema.safeParse(query).success, false);
  }
});
