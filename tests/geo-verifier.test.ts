import assert from 'node:assert/strict';
import test from 'node:test';

import { isKnownCrawler } from '../src/lib/client-traffic-probe';
import { safeCrawlerEvent } from '../src/lib/crawler-event';
import { classifyServerTraffic } from '../src/lib/traffic-classifier';

const classify = (userAgent: string) =>
  classifyServerTraffic({ pathname: '/', userAgent, headers: new Headers() });

test('live GEO crawler tokens are classified on server and client', () => {
  for (const token of [
    'Claude-SearchBot',
    'Claude-User',
    'OAI-SearchBot',
    'ChatGPT-User',
    'Perplexity-User',
  ]) {
    const ua = `Mozilla/5.0 (compatible; ${token}/1.0)`;
    assert.equal(classify(ua).botFamily, token.toLowerCase());
    assert.equal(classify(ua).trafficClass, 'bot_ai');
    assert.equal(isKnownCrawler(ua), true);
  }
});

test('Google-Extended retains legacy aggregate classification but supplies no crawler evidence', () => {
  const classification = classify('Google-Extended/1.0');
  assert.equal(classification.botFamily, 'google-extended');
  assert.equal(
    safeCrawlerEvent({
      configuredHost: 'example.test',
      requestHost: 'example.test',
      pathname: '/',
      method: 'GET',
      hasQuery: false,
      statusCode: 200,
      isHtml: true,
      observedAtMs: Date.now(),
      classification,
    }),
    null
  );
  assert.equal(isKnownCrawler('Google-Extended/1.0'), false);
});

test('GEO crawler names in a UA URL or inside a longer product token are not identities', () => {
  for (const agent of [
    'Example/1.0 (+https://example.test/Claude-User)',
    'Claude-User-Other/1.0',
  ]) {
    assert.equal(classify(agent).botFamily, '');
    assert.equal(isKnownCrawler(agent), false);
  }
});

test('collector persists provider proof only from the authenticated edge and matching family feed', async (t) => {
  Object.assign(process.env, {
    DATABASE_PROVIDER: 'sqlite',
    DATABASE_URL: 'file::memory:',
    DATABASE_AUTH_TOKEN: '',
    VITE_APP_URL: 'https://geo.test',
    TRAFFIC_CRAWLER_EVENTS_ENABLED: 'true',
    TRAFFIC_EDGE_SECRET: 'isolated-edge-fixture',
    TRAFFIC_GEO_VERIFY: 'false',
    TRAFFIC_GOOGLEBOT_VERIFY: 'true',
  });
  const { db } = await import('../src/core/db');
  const { trafficCrawlerEvent } = await import('../src/config/db/schema');
  const store = db();
  t.after(() => store.$client.close());
  // Empty in-memory fixture; do not run migrations or open any existing DB.
  await store.$client.execute(`CREATE TABLE traffic_crawler_event (
    id TEXT PRIMARY KEY, observed_at TEXT, host TEXT, safe_path TEXT, has_query INTEGER,
    kind TEXT, family TEXT, proof TEXT, method TEXT, status_code INTEGER, duration_ms INTEGER, is_html INTEGER
  )`);

  const feeds = new Map([
    ['https://openai.com/searchbot.json', '192.0.2.0/26'],
    ['https://openai.com/gptbot.json', '192.0.2.64/26'],
    ['https://claude.com/crawling/bots.json', '2001:db8::/48'],
    ['https://www.perplexity.ai/perplexity-user.json', '192.0.2.128/26'],
    [
      'https://developers.google.com/static/crawling/ipranges/common-crawlers.json',
      '192.0.2.192/26',
    ],
  ]);
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    seen.push(url);
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    const cidr = feeds.get(url);
    assert.ok(cidr, `Unexpected feed: ${url}`);
    return Response.json({
      creationTime: new Date().toISOString(),
      prefixes: [{ [cidr.includes(':') ? 'ipv6Prefix' : 'ipv4Prefix']: cidr }],
    });
  });
  const { observeServerRequest } =
    await import('../src/server/traffic/collector');
  let observedAtMs = Date.now();
  async function observe(
    agent: string,
    ip: string,
    authenticated: boolean,
    edgeBot = true
  ) {
    await observeServerRequest(
      new Request('https://geo.test/pricing?private=fixture', {
        headers: {
          'user-agent': `${agent}/${agent === 'Googlebot' ? '2.1' : '1.0'}`,
          'cf-connecting-ip': ip,
          'x-traffic-edge-secret': authenticated
            ? 'isolated-edge-fixture'
            : 'wrong',
          'x-cf-verified-bot': String(edgeBot),
        },
      }),
      new Response(null, { status: 204 }),
      { observedAtMs: observedAtMs++, durationMs: 0 }
    );
  }

  await observe('OAI-SearchBot', '192.0.2.1', true);
  process.env.TRAFFIC_GEO_VERIFY = 'true';
  await observe('OAI-SearchBot', '192.0.2.1', false);
  assert.deepEqual(seen, []);
  await observe('OAI-SearchBot', '192.0.2.1', true, false);
  await observe('GPTBot', '192.0.2.1', true);
  await observe('Claude-SearchBot', '2001:db8::1', true);
  await observe('Claude-User', '2001:db8::2', true);
  await observe('Perplexity-User', '192.0.2.128', true);
  await observe('Claude-Web', '2001:db8::1', true);
  await observe('OAI-SearchBot', '192.0.2.1, 192.0.2.2', true, false);
  await observe('OAI-SearchBot', '::ffff:c000:201', true, false);
  await observe('OAI-SearchBot', '2001:db8::3', true, false);
  await observe('Googlebot', '192.0.2.192', true);
  assert.deepEqual(seen, [...feeds.keys()]);
  const rows = await store
    .select()
    .from(trafficCrawlerEvent)
    .orderBy(trafficCrawlerEvent.observedAt);
  assert.deepEqual(
    rows.map((row: typeof trafficCrawlerEvent.$inferSelect) => [
      row.family,
      row.proof,
    ]),
    [
      ['oai-searchbot', 'edge_bot'],
      ['oai-searchbot', 'ua_only'],
      ['oai-searchbot', 'provider_verified'],
      ['gptbot', 'provider_mismatch'],
      ['claude-searchbot', 'provider_verified'],
      ['claude-user', 'provider_verified'],
      ['perplexity-user', 'provider_verified'],
      ['claude-web', 'edge_bot'],
      ['oai-searchbot', 'ua_only'],
      ['oai-searchbot', 'ua_only'],
      ['oai-searchbot', 'ua_only'],
      ['googlebot', 'google_verified'],
    ]
  );
  assert.doesNotMatch(
    JSON.stringify(rows),
    /192\.0\.2|2001:db8|isolated-edge|private=fixture/
  );
});

test('feeds coalesce demand, expire, and fail closed on oversized or malformed refreshes', async (t) => {
  const { geoProviderProof, geoFeedHealth } =
    await import('../src/server/traffic/geo-verifier');
  const family = 'chatgpt-user';
  const proof = () =>
    geoProviderProof(
      family,
      new Headers({ 'cf-connecting-ip': '192.0.2.0' }),
      true
    );
  const health = () => geoFeedHealth().find((item) => item.family === family);
  const f = { family, updatedAt: null };
  process.env.TRAFFIC_GEO_VERIFY = 'false';
  assert.deepEqual(health(), { ...f, state: 'off' });
  process.env.TRAFFIC_GEO_VERIFY = 'true';
  assert.deepEqual(health(), { ...f, state: 'idle' });
  let now = Date.parse('2026-12-19T00:00:00Z');
  const first = new Date(now).toISOString();
  t.mock.method(Date, 'now', () => now);
  const small = { prefixes: [{ ipv4Prefix: '192.0.2.0/32' }] };
  let phase = 'fresh';
  const fetcher = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, 'https://openai.com/chatgpt-user.json');
    if (phase === 'oversize')
      return new Response(' '.repeat(262145) + JSON.stringify(small));
    if (phase === 'malformed')
      return Response.json({
        prefixes: [...small.prefixes, { ipv4Prefix: '0.0.0.0/0' }],
      });
    return Response.json(small);
  });

  assert.deepEqual(await Promise.all([proof(), proof()]), [
    'provider_verified',
    'provider_verified',
  ]);
  assert.equal(fetcher.mock.callCount(), 1);
  assert.deepEqual(health(), { family, state: 'fresh', updatedAt: first });
  now += 12 * 60 * 60_000;
  assert.deepEqual(health(), { family, state: 'stale', updatedAt: first });
  phase = 'oversize';
  assert.equal(await proof(), undefined);
  assert.deepEqual(health(), { family, state: 'error', updatedAt: first });
  assert.equal(await proof(), undefined);
  assert.equal(fetcher.mock.callCount(), 2);
  now += 15 * 60_000;
  phase = 'malformed';
  assert.equal(await proof(), undefined);
  assert.deepEqual(health(), { family, state: 'error', updatedAt: first });
  now += 15 * 60_000;
  phase = 'fresh';
  assert.equal(await proof(), 'provider_verified');
  assert.deepEqual(health(), {
    family,
    state: 'fresh',
    updatedAt: new Date(now).toISOString(),
  });
  assert.equal(fetcher.mock.callCount(), 4);
});
