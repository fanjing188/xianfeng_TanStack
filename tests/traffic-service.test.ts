import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after as nodeAfter, test as nodeTest } from 'node:test';
import { eq } from 'drizzle-orm';

import type { TrafficBeaconPayload } from '../src/lib/traffic-types';

const vitest = globalThis as {
  test?: typeof nodeTest;
  afterAll?: typeof nodeAfter;
};
const test = vitest.test ?? nodeTest;
const after = vitest.afterAll ?? nodeAfter;

const dir = await mkdtemp(join(tmpdir(), 'traffic-analytics-'));
const app = 'http://localhost:3000';
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + join(dir, 'traffic.db'),
  NODE_ENV: 'test',
  VITE_APP_URL: app,
  AUTH_URL: app,
  AUTH_SECRET: 'isolated-traffic-test-not-a-credential',
  GUEST_IP_HEADER: 'x-real-ip',
  TURNSTILE_SECRET_KEY: 'isolated-turnstile-test-placeholder',
});
delete process.env.TRAFFIC_EDGE_SECRET;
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
const service = await import('../src/modules/traffic/service');
const collector = await import('../src/server/traffic/collector');
const { defaults } = await import('../src/lib/guest-policy');
const { initialize, visitor } = await import('../src/server/guest/identity');
const { quote, admit } = await import('../src/server/guest/activity');
const { network } = await import('../src/server/guest/shared');
const { Route } = await import('../src/routes/api/analytics/collect');

after(async () => {
  await service.flushTrafficBuffer();
  db().$client.close();
  await rm(dir, { recursive: true, force: true });
});

const userAgent =
  'Mozilla/5.0 (X11; Linux) AppleWebKit/537.36 Chrome/132.0.0.0 Safari/537.36';
function request(
  path: string,
  ip: string,
  headers: Record<string, string> = {}
) {
  return new Request(app + path, {
    headers: {
      'x-real-ip': ip,
      'user-agent': userAgent,
      'accept-language': 'en',
      'sec-ch-ua': '"Chromium";v="132"',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
      ...headers,
    },
  });
}
const html = () =>
  new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
const passive: TrafficBeaconPayload = {
  path: '/',
  stage: 'load',
  dwellMs: 500,
  visible: true,
  webdriver: false,
  outerZero: false,
  softwareWebgl: false,
  pointerMoved: false,
  scrolled: false,
  keyPressed: false,
  touched: false,
  noLanguages: false,
};

test('collector, privacy, buffered requests, and idempotent beacon upgrades', async () => {
  const a = request('/?utm_source=google&prompt=private-fixture', '192.0.2.1', {
    referer: 'https://example.com/private-file?token=private-fixture',
    cookie: 'guest=private-fixture',
    'cf-ray': 'fixture',
    'cf-ipcountry': 'US',
    'x-cf-asn': '16509',
  });
  await collector.observeServerRequest(a, html());
  await collector.observeServerRequest(a, html());
  await collector.observeServerRequest(
    request('/llms.txt', '192.0.2.2', { 'user-agent': 'GPTBot/1.0' }),
    new Response('Discovery')
  );
  await collector.observeServerRequest(
    request('/api/config/public', '192.0.2.3'),
    html()
  );
  assert.equal((await db().select().from(schema.trafficHourlyStat)).length, 0);

  const hash = collector.trafficNetworkHash(a);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, network(a));
  const load = { networkHash: hash, path: '/', beacon: passive };
  assert.equal(
    (await service.upgradeVisitFromBeacon(load)).tier,
    'human_passive'
  );
  const engaged = {
    ...load,
    beacon: {
      ...passive,
      stage: 'engage' as const,
      pointerMoved: true,
      dwellMs: 5000,
    },
  };
  const concurrent = await Promise.all(
    Array.from({ length: 3 }, () => service.upgradeVisitFromBeacon(engaged))
  );
  assert.ok(concurrent.every((item) => item.tier === 'human_engaged'));
  assert.equal(
    (await service.upgradeVisitFromBeacon(load)).tier,
    'human_engaged'
  );

  const overview = await service.getTrafficOverview({ range: '24h' });
  assert.equal(overview.totals.requests, 3);
  assert.equal(overview.totals.uniqueVisitors, 3);
  assert.equal(overview.totals.humanEngaged, 1);
  assert.equal(overview.totals.suspectedBot, 1);
  assert.equal(overview.totals.botAi, 1);
  assert.equal(overview.series.length, 24);
  const bots = await service.getTrafficBots({ range: '7d' });
  assert.equal(bots.aiBots[0].botFamily, 'gptbot');
  assert.equal(bots.aiBots[0].llmsHits, 1);
  assert.equal(bots.suspiciousNetworks[0].networkHash, hash);

  const samples = await service.getTrafficSamples({
    range: '30d',
    search: hash.slice(0, 12),
    page: 1,
    pageSize: 1,
  });
  assert.equal(samples.total, 2);
  assert.equal(samples.items.length, 1);
  assert.equal(samples.items[0].asn, '');
  assert.ok(!samples.items[0].country);
  assert.equal(samples.items[0].sourceHost, 'google.com');
  assert.doesNotMatch(JSON.stringify(samples), /private-fixture|192\.0\.2\.1/);
  const humans = await service.getTrafficSamples({
    range: '24h',
    trafficClass: 'human_engaged',
  });
  assert.equal(humans.items[0].dwellBucket, '3_15s');
  assert.equal(humans.items[0].jsVerified, true);
});

test('trusted network prefix and edge spoof controls', async () => {
  const first = request('/', '2001:db8:1::1');
  const same = request('/', '2001:db8:1::ff');
  const other = request('/', '2001:db8:2::1');
  assert.equal(
    collector.trafficNetworkHash(first),
    collector.trafficNetworkHash(same)
  );
  assert.notEqual(
    collector.trafficNetworkHash(first),
    collector.trafficNetworkHash(other)
  );
  process.env.TRAFFIC_EDGE_SECRET = 'fixture-edge-value';
  try {
    await collector.observeServerRequest(
      request('/robots.txt', '192.0.2.11', {
        'user-agent': 'Googlebot',
        'cf-ray': 'fixture',
        'x-cf-verified-bot': 'false',
        'x-traffic-edge-secret': 'wrong',
      }),
      new Response('robots')
    );
    await collector.observeServerRequest(
      request('/robots.txt', '192.0.2.12', {
        'user-agent': 'Googlebot',
        'x-cf-verified-bot': 'false',
        'x-cf-asn': '4294967295',
        'x-traffic-edge-secret': process.env.TRAFFIC_EDGE_SECRET,
      }),
      new Response('robots')
    );
    const bots = await service.getTrafficBots({ range: '24h' });
    assert.equal(bots.searchBots[0].botFamily, 'googlebot');
    assert.equal(bots.automatedThreats[0].botFamily, 'spoofed');
    const samples = await service.getTrafficSamples({
      range: '24h',
      search: 'spoofed',
    });
    assert.equal(samples.items[0].asn, '4294967295');
  } finally {
    delete process.env.TRAFFIC_EDGE_SECRET;
  }
});

test('beacon route limits repeated requests and rejects cross-origin and extra fields', async () => {
  const handlers = Route.options.server?.handlers;
  assert(handlers && typeof handlers === 'object' && 'POST' in handlers);
  const post = handlers.POST as (arg: {
    request: Request;
  }) => Promise<Response>;
  const send = (ip: string, origin: string, body: unknown) =>
    post({
      request: new Request(app + '/api/analytics/collect', {
        method: 'POST',
        headers: { 'x-real-ip': ip, origin },
        body: JSON.stringify(body),
      }),
    });
  assert.equal(
    (await send('192.0.2.21', 'https://example.com', passive)).status,
    403
  );
  assert.equal(
    (await send('192.0.2.22', app, { ...passive, prompt: 'not-accepted' }))
      .status,
    400
  );
  assert.equal(
    (await send('192.0.2.23', app, { ...passive, path: '/?token=x' })).status,
    400
  );
  await collector.observeServerRequest(request('/', '192.0.2.24'), html());
  const load = await send('192.0.2.24', app, passive);
  assert.equal(load.status, 200);
  assert.equal((await load.json()).data.tier, 'human_passive');
  assert.equal((await send('192.0.2.24', app, passive)).status, 429);
});

test('funnel uses human accounts, paid timestamps, and exact trial admissions', async () => {
  await db()
    .insert(schema.user)
    .values([
      {
        id: 'traffic-person',
        type: 'user',
        name: 'Fixture person',
        email: 'person@example.test',
        utmSource: 'google',
        country: 'US',
      },
      {
        id: 'traffic-agent',
        type: 'api',
        name: 'Fixture agent',
        email: 'agent@example.test',
      },
    ]);
  const order = {
    userId: 'traffic-person',
    status: 'paid',
    amount: 290,
    currency: 'USD',
    paymentProvider: 'fixture',
    checkoutInfo: '{}',
    paidAt: new Date(),
  };
  await db()
    .insert(schema.order)
    .values([
      {
        ...order,
        id: 'traffic-one-time',
        orderNo: 'traffic-one-time',
        paymentType: 'one-time',
      },
      {
        ...order,
        id: 'traffic-renew',
        orderNo: 'traffic-renew',
        paymentType: 'renew',
      },
      {
        ...order,
        id: 'traffic-unpaid',
        orderNo: 'traffic-unpaid',
        paymentType: 'one-time',
        paidAt: null,
        status: 'created',
      },
    ]);
  await db().insert(schema.promotionReservation).values({
    id: 'trial-test',
    owner: 'trial-owner',
    campaign: 'trial',
    state: 'success',
    data: '{}',
    created: new Date().toISOString(),
    cost: 1,
  });
  const funnel = await service.getTrafficFunnel({ range: '24h' });
  assert.equal(funnel.steps.guestTrials, 1);
  assert.equal(funnel.steps.signups, 1);
  assert.equal(funnel.steps.checkouts, 2);
  assert.equal(funnel.steps.paid, 1);
  const selected = await service.getTrafficFunnel({
    range: '7d',
    source: 'google.com',
    country: 'US',
  });
  assert.equal(selected.steps.signups, 1);
  assert.equal(selected.steps.paid, 1);
  assert.equal(selected.steps.guestTrials, 0);
  assert.equal(selected.byLanding.length, 0);
});

test('direct x-traffic-* edge headers and ASN sample search work end-to-end', async () => {
  process.env.TRAFFIC_EDGE_SECRET = 'edge-fixture-secret';
  try {
    const spoofed = request('/pricing', '198.51.100.77', {
      'user-agent':
        'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'x-traffic-edge-secret': 'edge-fixture-secret',
      'x-traffic-verified-bot': 'false',
      'x-traffic-asn': '24940',
      'cf-ipcountry': 'DE',
    });
    await collector.observeServerRequest(spoofed, html());
    await service.flushTrafficBuffer();

    const byAsn = await service.getTrafficSamples({
      range: '24h',
      search: '24940',
    });
    assert.equal(byAsn.total, 1);
    assert.equal(byAsn.items[0].trafficClass, 'bot_automated');
    assert.equal(byAsn.items[0].botFamily, 'spoofed');
    assert.equal(byAsn.items[0].asn, '24940');
    assert.ok(byAsn.items[0].reasons.includes('spoofed_search_bot'));
    assert.ok(byAsn.items[0].reasons.includes('dc_asn'));
  } finally {
    delete process.env.TRAFFIC_EDGE_SECRET;
  }
});

test('Cloudflare traffic only records the country supplied by its authenticated edge', async () => {
  const { getCountryFromCtx } = await import('../src/lib/cookie');
  assert.equal(
    getCountryFromCtx({
      headers: new Headers({ 'x-vercel-ip-country': 'ca' }),
    }),
    'CA'
  );
  assert.equal(
    getCountryFromCtx({
      headers: new Headers({ 'cloudfront-viewer-country': 'jp' }),
    }),
    'JP'
  );

  const edgeSecret = 'fixture-country-proof';
  const trusted = { 'x-traffic-edge-secret': edgeSecret };
  const cases: [string, Record<string, string>, string][] = [
    ['Vercel fallback', { ...trusted, 'x-vercel-ip-country': 'CA' }, ''],
    [
      'CloudFront fallback',
      { ...trusted, 'cloudfront-viewer-country': 'JP' },
      '',
    ],
    [
      'valid Cloudflare country',
      { ...trusted, 'cf-ipcountry': 'de', 'x-vercel-ip-country': 'CA' },
      'DE',
    ],
    [
      'unknown country',
      { ...trusted, 'cf-ipcountry': 'XX', 'cloudfront-viewer-country': 'JP' },
      '',
    ],
    ['Tor sentinel', { ...trusted, 'cf-ipcountry': 'T1' }, ''],
    ['missing edge proof', { 'cf-ray': 'fixture', 'cf-ipcountry': 'DE' }, ''],
    [
      'wrong edge proof',
      { 'x-traffic-edge-secret': 'incorrect-proof', 'cf-ipcountry': 'DE' },
      '',
    ],
  ];
  process.env.TRAFFIC_EDGE_SECRET = edgeSecret;
  try {
    const countries: [string, string][] = [];
    for (const [index, [name, headers]] of cases.entries()) {
      const visit = request('/pricing', `198.51.100.${index + 140}`, headers);
      await collector.observeServerRequest(visit, html());
      await service.flushTrafficBuffer();
      const samples = await service.getTrafficSamples({
        range: '24h',
        search: network(visit),
      });
      assert.equal(samples.total, 1, name);
      countries.push([name, samples.items[0].country]);
    }
    assert.deepEqual(
      countries,
      cases.map(([name, , country]) => [name, country])
    );
  } finally {
    delete process.env.TRAFFIC_EDGE_SECRET;
  }
});
