import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after as nodeAfter, test as nodeTest } from 'node:test';

const vitest = globalThis as {
  test?: typeof nodeTest;
  afterAll?: typeof nodeAfter;
};
const test = vitest.test ?? nodeTest;
const after = vitest.afterAll ?? nodeAfter;
const eventInput = {
  observedAtMs: Date.UTC(2026, 11, 19, 10, 11, 12, 123),
  configuredHost: 'example.test',
  requestHost: 'example.test',
  pathname: '/zh/pricing/',
  method: 'GET',
  hasQuery: true,
  statusCode: 404,
  isHtml: false,
  durationMs: 8.6,
  classification: {
    trafficClass: 'bot_search' as const,
    botFamily: 'googlebot',
  },
};

test('safe crawler event projects an exact public path without request strings', async () => {
  const { safeCrawlerEvent } = await import('../src/lib/crawler-event');
  assert.deepEqual(safeCrawlerEvent(eventInput), {
    observedAt: '2026-12-19T10:11:12.123Z',
    host: 'example.test',
    safePath: '/zh/pricing/',
    hasQuery: 1,
    kind: 'page',
    family: 'googlebot',
    proof: 'ua_only',
    method: 'GET',
    statusCode: 404,
    durationMs: 9,
    isHtml: 0,
  });
  const privatePaths = [
    '/%70ricing',
    '/pricing//',
    '/account/private-fixture',
    '/blog/private-fixture',
  ];
  for (const pathname of privatePaths) {
    const record = safeCrawlerEvent({ ...eventInput, pathname });
    assert.equal(record?.kind, 'group');
    assert.ok(!JSON.stringify(record).includes('private-fixture'));
  }
  assert.equal(
    safeCrawlerEvent({ ...eventInput, requestHost: 'elsewhere.test' }),
    null
  );
  assert.equal(
    safeCrawlerEvent({ ...eventInput, pathname: '/robots.txt' })?.kind,
    'discovery'
  );
});

test('standalone crawler views match the requested public page and its locale aliases', async () => {
  const { crawlerEventPathsInTrafficGroup } =
    await import('../src/lib/crawler-event');
  const privacy = crawlerEventPathsInTrafficGroup('/privacy-policy');
  assert.deepEqual(privacy, [
    '/privacy-policy',
    '/privacy-policy/',
    '/en/privacy-policy',
    '/en/privacy-policy/',
    '/zh/privacy-policy',
    '/zh/privacy-policy/',
  ]);
  assert.ok(
    crawlerEventPathsInTrafficGroup('/other').includes('/privacy-policy')
  );
  assert.ok(!privacy.includes('/terms-of-service'));
});

test('crawler trust never upgrades an unauthenticated or family-unverified edge signal', async () => {
  const { safeCrawlerEvent } = await import('../src/lib/crawler-event');
  assert.equal(
    safeCrawlerEvent({ ...eventInput, edgeTrusted: false, cfVerifiedBot: true })
      ?.proof,
    'ua_only'
  );
  assert.equal(
    safeCrawlerEvent({ ...eventInput, edgeTrusted: true, cfVerifiedBot: true })
      ?.proof,
    'edge_bot'
  );
  assert.equal(
    safeCrawlerEvent({
      ...eventInput,
      edgeTrusted: true,
      cfVerifiedBot: false,
    }),
    null
  );
  assert.equal(
    safeCrawlerEvent({
      ...eventInput,
      classification: { trafficClass: 'bot_automated', botFamily: 'spoofed' },
    }),
    null
  );
});

test('crawler event persistence adds the same minimal contract to every schema', async () => {
  const { getTableColumns } = await import('drizzle-orm');
  for (const schema of await Promise.all([
    import('../src/config/db/schema'),
    import('../src/config/db/schema.sqlite'),
    import('../src/config/db/schema.postgres'),
    import('../src/config/db/schema.mysql'),
  ])) {
    const table = Reflect.get(schema, 'trafficCrawlerEvent');
    assert.ok(table, 'missing trafficCrawlerEvent');
    assert.deepEqual(Object.keys(getTableColumns(table)), [
      'id',
      'observedAt',
      'host',
      'safePath',
      'hasQuery',
      'kind',
      'family',
      'proof',
      'method',
      'statusCode',
      'durationMs',
      'isHtml',
    ]);
  }
});

let fixture: ReturnType<typeof isolatedDb> | undefined;
async function isolatedDb() {
  const dir = await mkdtemp(join(tmpdir(), 'crawler-events-'));
  const url = 'file:' + join(dir, 'traffic.db');
  try {
    Object.assign(process.env, {
      DATABASE_PROVIDER: 'sqlite',
      DATABASE_URL: url,
      VITE_APP_URL: 'https://example.test',
      GUEST_IP_HEADER: 'x-real-ip',
      AUTH_SECRET: 'isolated-crawler-test-placeholder',
    });
    delete process.env.DATABASE_AUTH_TOKEN;
    delete process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED;
    delete process.env.TRAFFIC_EDGE_SECRET;
    execFileSync(
      process.execPath,
      [
        'node_modules/drizzle-kit/bin.cjs',
        'push',
        '--dialect=sqlite',
        '--schema=./src/config/db/schema.sqlite.ts',
        '--url=' + url,
        '--force',
      ],
      { stdio: 'pipe' }
    );
    const { db } = await import('../src/core/db');
    return { db: db(), dir, schema: await import('../src/config/db/schema') };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
after(async () => {
  if (!fixture) return;
  const data = await fixture.catch(() => undefined);
  if (!data) return;
  data.db.$client.close();
  await rm(data.dir, { recursive: true, force: true });
});

test('crawler event persistence ignores a duplicate UUID but keeps another event at the same millisecond', async () => {
  const { db, schema } = await (fixture ??= isolatedDb());
  const { safeCrawlerEvent } = await import('../src/lib/crawler-event');
  const { crawlerHealth, persistCrawlerEvents } =
    await import('../src/modules/traffic/crawler-storage');
  const cold = crawlerHealth();
  assert.equal(cold.enabled, false);
  assert.equal(cold.lastSuccess, null);
  assert.equal(cold.dropped, 0);
  assert.equal(cold.failed, 0);
  const event = safeCrawlerEvent(eventInput)!;
  const id = crypto.randomUUID();
  const second = crypto.randomUUID();
  await persistCrawlerEvents([
    { ...event, id },
    { ...event, id: second },
  ]);
  await persistCrawlerEvents([{ ...event, id, statusCode: 503 }]);
  const rows = await db.select().from(schema.trafficCrawlerEvent);
  assert.deepEqual(
    rows
      .map((row: typeof schema.trafficCrawlerEvent.$inferSelect) => row.id)
      .sort(),
    [id, second].sort()
  );
  assert.ok(
    rows.every(
      (row: typeof schema.trafficCrawlerEvent.$inferSelect) =>
        row.observedAt === event.observedAt && row.statusCode === 404
    )
  );
});

test('crawler burst is opt-in and independent of legacy sampling', async () => {
  const { db, schema } = await (fixture ??= isolatedDb());
  const { observeServerRequest } =
    await import('../src/server/traffic/collector');
  const { flushTrafficBuffer } = await import('../src/modules/traffic/service');
  const { crawlerHealth } =
    await import('../src/modules/traffic/crawler-storage');
  const before = (await db.select().from(schema.trafficCrawlerEvent)).length;
  const headers = { 'x-real-ip': '192.0.2.42', 'user-agent': 'Googlebot/2.1' };
  const req = new Request('https://example.test/pricing', { headers });
  const html = () =>
    new Response('<p>test</p>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  const timing = { observedAtMs: eventInput.observedAtMs, durationMs: 12.6 };
  const sampleCount = async () =>
    (await db.select().from(schema.trafficVisitLog)).length;
  const beforeSamples = await sampleCount();
  assert.equal(crawlerHealth().enabled, false);
  await observeServerRequest(req, html(), timing);
  assert.equal(
    (await db.select().from(schema.trafficCrawlerEvent)).length,
    before
  );
  process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED = 'true';
  try {
    assert.equal(crawlerHealth().enabled, true);
    await Promise.all(
      Array.from({ length: 6 }, () => observeServerRequest(req, html(), timing))
    );
    const rows = await db.select().from(schema.trafficCrawlerEvent);
    assert.equal(rows.length, before + 6);
    assert.equal(
      rows.filter(
        (row: typeof schema.trafficCrawlerEvent.$inferSelect) =>
          row.safePath === '/pricing' &&
          row.durationMs === 13 &&
          row.isHtml === 1 &&
          row.host === crawlerHealth().host
      ).length,
      6
    );
    await flushTrafficBuffer();
    assert.equal((await sampleCount()) - beforeSamples, 4);
  } finally {
    delete process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED;
  }
});

test('authenticated edge + fresh common crawler range reaches the verified report without storing addresses', async (t) => {
  const { schema, db } = await (fixture ??= isolatedDb());
  const { observeServerRequest } =
    await import('../src/server/traffic/collector');
  const { getCrawlerEvents } =
    await import('../src/modules/traffic/crawler-events');
  const at = Date.now() - 5000;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(
      url,
      'https://developers.google.com/static/crawling/ipranges/common-crawlers.json'
    );
    calls++;
    return Response.json({
      creationTime: new Date(at - 60000).toISOString(),
      prefixes: [{ ipv4Prefix: '192.0.2.0/27' }],
    });
  });
  const edge = crypto.randomUUID();
  Object.assign(process.env, {
    TRAFFIC_CRAWLER_EVENTS_ENABLED: 'true',
    TRAFFIC_EDGE_SECRET: edge,
    TRAFFIC_GOOGLEBOT_VERIFY: 'true',
  });
  try {
    const visit = (offset: number, extra: Record<string, string>) =>
      observeServerRequest(
        new Request('https://example.test/pricing', {
          headers: {
            'user-agent': 'Googlebot/2.1',
            'cf-connecting-ip': '192.0.2.4',
            'x-traffic-edge-secret': edge,
            'x-cf-verified-bot': 'true',
            ...extra,
          },
        }),
        new Response(null, { headers: { 'content-type': 'text/html' } }),
        { observedAtMs: at + offset, durationMs: 7 }
      );
    await visit(0, { 'x-traffic-edge-secret': 'invalid' });
    await visit(1, {
      'cf-connecting-ip': '198.51.100.7',
      'x-forwarded-for': '192.0.2.4',
    });
    await visit(2, { 'x-cf-verified-bot': '' });
    await visit(3, { 'user-agent': 'Googlebot-Image/1.0' });
    await visit(4, {});
    await visit(1004, {});
    const report = await getCrawlerEvents({
      range: '24h',
      group: '/pricing',
      family: 'googlebot',
    });
    assert.equal(report.metrics?.count, 2);
    assert.equal(report.metrics?.medianMs, 1000);
    assert.equal(calls, 1);
    const rows = await db.select().from(schema.trafficCrawlerEvent);
    assert.ok(!JSON.stringify(rows).includes('192.0.2.4'));
  } finally {
    delete process.env.TRAFFIC_GOOGLEBOT_VERIFY;
    delete process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED;
    delete process.env.TRAFFIC_EDGE_SECRET;
  }
});

test('crawler coverage caps each instance at 500 outstanding events', async () => {
  const { db, schema } = await (fixture ??= isolatedDb());
  const { safeCrawlerEvent } = await import('../src/lib/crawler-event');
  const { crawlerHealth, enqueueCrawlerEvent } =
    await import('../src/modules/traffic/crawler-storage');
  const before = crawlerHealth();
  const beforeCount = (await db.select().from(schema.trafficCrawlerEvent))
    .length;
  process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED = 'true';
  try {
    const event = safeCrawlerEvent(eventInput)!;
    await Promise.all(
      Array.from({ length: 503 }, () => enqueueCrawlerEvent(event))
    );
    const health = crawlerHealth();
    assert.equal(health.dropped - before.dropped, 3);
    assert.equal(health.failed, before.failed);
    assert.ok(health.lastSuccess && health.lastSuccess >= health.startedAt);
    assert.equal(health.startedAt, before.startedAt);
    assert.equal(
      (await db.select().from(schema.trafficCrawlerEvent)).length,
      beforeCount + 500
    );
  } finally {
    delete process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED;
  }
});

test('failed crawler writes preserve the original response and report a gap', async () => {
  const { db } = await (fixture ??= isolatedDb());
  const { observeServerRequest } =
    await import('../src/server/traffic/collector');
  const { crawlerHealth } =
    await import('../src/modules/traffic/crawler-storage');
  const before = crawlerHealth();
  const response = new Response('unchanged', { status: 503 });
  const request = new Request('https://example.test/pricing', {
    headers: { 'user-agent': 'Googlebot/2.1' },
  });
  let background: Promise<void> | undefined;
  Object.assign(request, {
    waitUntil: (work: Promise<void>) => {
      background = work;
    },
  });
  await db.$client
    .execute(`CREATE TEMP TRIGGER reject_crawler_event BEFORE INSERT ON traffic_crawler_event
    BEGIN SELECT RAISE(ABORT, 'isolated write failure'); END`);
  process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED = 'true';
  try {
    await observeServerRequest(request, response, {
      observedAtMs: eventInput.observedAtMs,
      durationMs: 3,
    });
    assert.ok(background);
    await background;
    assert.equal(crawlerHealth().failed, before.failed + 1);
    assert.equal(crawlerHealth().lastSuccess, before.lastSuccess);
    assert.equal(response.status, 503);
    assert.equal(await response.text(), 'unchanged');
  } finally {
    delete process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED;
    await db.$client.execute('DROP TRIGGER reject_crawler_event');
  }
});

test('crawler observations keep errors, HEAD and 304 distinct without trusting forwarded hosts', async () => {
  const { db, schema } = await (fixture ??= isolatedDb());
  const { observeServerRequest } =
    await import('../src/server/traffic/collector');
  const rawUa = 'Googlebot/2.1 synthetic-fixture-value';
  const { eq } = await import('drizzle-orm');
  const observedAtMs = eventInput.observedAtMs + 1000;
  const call = (
    path: string,
    status: number,
    opts: {
      host?: string;
      method?: string;
      ua?: string;
      headers?: Record<string, string>;
    } = {}
  ) =>
    observeServerRequest(
      new Request(`https://${opts.host ?? 'example.test'}${path}`, {
        method: opts.method,
        headers: { 'user-agent': opts.ua ?? rawUa, ...opts.headers },
      }),
      new Response(null, { status }),
      { observedAtMs, durationMs: 0 }
    );
  process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED = 'true';
  try {
    await call('/pricing', 503, { headers: { 'x-cf-verified-bot': 'true' } });
    await call('/pricing?', 304, { method: 'HEAD' });
    await call('/pricing', 200);
    await call('/pricing', 200, { ua: 'Mozilla/5.0' });
    await call('/pricing', 200, { method: 'POST' });
    await call('/api/private-fixture', 503);
    await call('/pricing', 503, {
      host: 'proxy.other.test',
      headers: {
        'x-forwarded-host': 'example.test',
        forwarded: 'host=example.test',
      },
    });
    const rows: (typeof schema.trafficCrawlerEvent.$inferSelect)[] = await db
      .select()
      .from(schema.trafficCrawlerEvent)
      .where(
        eq(
          schema.trafficCrawlerEvent.observedAt,
          new Date(observedAtMs).toISOString()
        )
      );
    assert.deepEqual(rows.map((row) => row.statusCode).sort(), [200, 304, 503]);
    assert.ok(
      rows.every(
        (row) =>
          row.safePath === '/pricing' &&
          row.kind === 'page' &&
          row.proof === 'ua_only' &&
          row.isHtml === 0
      )
    );
    assert.deepEqual(
      rows
        .filter((row) => row.method === 'HEAD')
        .map((row) => [row.statusCode, row.hasQuery]),
      [[304, 1]]
    );
    assert.ok(!JSON.stringify(rows).includes('synthetic-fixture-value'));
  } finally {
    delete process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED;
  }
});
