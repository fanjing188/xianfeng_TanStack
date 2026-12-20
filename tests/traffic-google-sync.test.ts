import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATABASE_PROVIDER = 'sqlite';
process.env.DATABASE_AUTH_TOKEN = '';
process.env.VITE_APP_URL = 'https://example.test';
process.env.CONFIG_ENCRYPTION_KEY = 'isolated-sync-fixture';
for (const key of Object.keys(process.env)) {
  if (key.startsWith('TRAFFIC_GSC_') || key.startsWith('GA4_'))
    delete process.env[key];
}

type Storage = typeof import('../src/modules/traffic/sync-storage');
let store: Storage;
const fixtureRoot = join(process.cwd(), '.verify', 'google-sync');
await mkdir(fixtureRoot, { recursive: true });
const dir = await mkdtemp(join(fixtureRoot, 'traffic-google-sync-'));
process.env.DATABASE_URL = 'file:' + join(dir, 'fixture.db');

before(async () => {
  store = await import('../src/modules/traffic/sync-storage');
  const { db } = await import('../src/core/db');
  const { sql } = await import('drizzle-orm');
  const migration = await readFile(
    new URL('../drizzle/traffic/003.sqlite.sql', import.meta.url),
    'utf8'
  );
  for (const ddl of migration.split(';').filter((str) => str.trim()))
    await db().run(sql.raw(ddl));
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
});

after(async () => {
  const { db } = await import('../src/core/db');
  db().$client.close();
  await rm(dir, { recursive: true, force: true });
});

test('scheduler can be disposed and restarted after a local hot reload', async (t) => {
  const { startGoogleSyncScheduler } =
    await import('../src/server/traffic/google-sync');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ticks = 0;
  const tick = async () => {
    ticks++;
  };
  const stop = startGoogleSyncScheduler(tick);
  assert.equal(typeof stop, 'function');
  startGoogleSyncScheduler(tick);
  t.mock.timers.tick(1000);
  stop();
  await Promise.resolve();
  t.mock.timers.tick(61000);
  assert.equal(ticks, 1);
  const again = startGoogleSyncScheduler(tick);
  t.mock.timers.tick(1000);
  again();
  assert.equal(ticks, 2);
});

test('logs only a fixed scheduler error and retries the next tick', async (t) => {
  const { startGoogleSyncScheduler } =
    await import('../src/server/traffic/google-sync');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const log = t.mock.method(console, 'error', () => {});
  let ticks = 0;
  const stop = startGoogleSyncScheduler(async () => {
    if (++ticks === 1) throw new Error('fixture callback with private data');
  });
  try {
    t.mock.timers.tick(1000);
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(60_000);
    assert.equal(ticks, 2);
    assert.deepEqual(
      log.mock.calls.map(({ arguments: args }) => args),
      [['Google traffic sync scheduler unavailable']]
    );
  } finally {
    stop();
  }
});

test('claims only one concurrent writer, fences an expired lease and hides the old generation', async () => {
  await store.setSyncHours('gsc', 0);
  assert.equal((await store.getSyncRow('gsc'))?.hours, 0);
  const now = 1_800_000_000_000;
  const [first, duplicate] = await Promise.all([
    store.claimSync('gsc', 'grant-a', 'run-a', now, false, 1000),
    store.claimSync('gsc', 'grant-a', 'run-b', now, false, 1000),
  ]);
  assert.equal(Number(!!first) + Number(!!duplicate), 1);
  const winner = first ?? duplicate!;
  assert.equal(winner.hours, 0);
  assert.equal(
    await store.claimSync('gsc', 'grant-b', 'run-c', now, false, 1000),
    undefined
  );
  const replacement = await store.claimSync(
    'gsc',
    'grant-b',
    'run-d',
    now + 1000,
    false,
    1000
  );
  assert.equal(replacement?.generation, 'grant-b');
  assert.equal(
    await store.finishSync(winner, 'success', now + 1001, { old: true }),
    false
  );
  assert.equal(
    await store.finishSync(replacement!, 'success', now + 1002, {
      fresh: true,
    }),
    true
  );
  assert.deepEqual(
    store.syncSnapshot((await store.getSyncRow('gsc'))!, 'grant-a'),
    {}
  );
  assert.deepEqual(
    store.syncSnapshot((await store.getSyncRow('gsc'))!, 'grant-b'),
    { fresh: true }
  );
});

test('scheduled execution deduplicates across instances, records history, and a failed refresh retains the successful cache', async () => {
  const { createGoogleSync } =
    await import('../src/server/traffic/google-sync');
  const { db } = await import('../src/core/db');
  const { taskRun } = await import('../src/config/db/schema');
  let now = 1_900_000_000_000;
  let generation: string | null = 'test-ga4';
  let fail = false;
  let calls = 0;
  let release = () => {};
  let started = () => {};
  const inFlight = new Promise<void>((resolve) => {
    started = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const deps = {
    now: () => now,
    generation: async (provider: 'ga4' | 'gsc') =>
      provider === 'ga4' ? generation : null,
    collect: async () => {
      calls++;
      started();
      await pending;
      return fail
        ? { succeeded: 0, failed: 1, updates: {} }
        : { succeeded: 1, failed: 0, updates: { report: 123 } };
    },
  };
  const one = createGoogleSync(deps);
  const two = createGoogleSync(deps);
  assert.equal((await one.getSyncStatus()).ga4.hours, 1);
  const first = one.tick();
  await inFlight;
  try {
    await two.tick();
    assert.equal((await two.getSyncStatus()).ga4.state, 'running');
    assert.equal(calls, 1);
  } finally {
    release();
    await first;
  }
  assert.deepEqual(await one.readCache('ga4'), { report: 123 });
  assert.equal((await one.getSyncStatus()).ga4.lastSuccess, now);
  now += 3_600_000;
  fail = true;
  await two.tick();
  assert.equal(calls, 2);
  assert.deepEqual(await one.readCache('ga4'), { report: 123 });
  const status = (await one.getSyncStatus()).ga4;
  assert.equal(status.state, 'error');
  assert.equal(status.lastSuccess, now - 3_600_000);
  assert.deepEqual(
    (await db().select().from(taskRun))
      .map((r: { status: string }) => r.status)
      .sort(),
    ['failed', 'success']
  );
  generation = null;
  assert.equal(await one.readCache('ga4'), null);
  assert.equal((await one.getSyncStatus()).ga4.lastSuccess, null);
  generation = 'different-grant';
  assert.deepEqual(await one.readCache('ga4'), {});
});

test('index inspection is daily and failed sections keep the last successful snapshot', async () => {
  const { collectSearchReports } =
    await import('../src/server/traffic/google-sync-reports');
  let inspected = 0;
  const inspection = {
    status: 'ok',
    verdict: 'PASS',
    checkedAt: '2026-12-20T01:00:00Z',
    lastCrawlTime: null,
  } as const;
  const start = 1_900_000_000_000;
  const args = {
    provider: 'gsc',
    generation: 'fixture',
    mode: 'sync',
    signal: new AbortController().signal,
  } as const;
  const first = await collectSearchReports(
    { ...args, startedAt: start, before: {} },
    async (path, inspect) => {
      if (inspect) inspected++;
      return {
        status: 'ok',
        path,
        performance: { status: 'empty' },
        inspection,
      };
    },
    ['/']
  );
  const second = await collectSearchReports(
    { ...args, startedAt: start + 3_600_000, before: first.updates },
    async (path, inspect) => {
      if (inspect) inspected++;
      return {
        status: 'ok',
        path,
        performance: { status: 'quota_limited' },
        inspection: { status: 'unavailable' },
      };
    },
    ['/']
  );
  assert.equal(inspected, 1);
  assert.equal(second.failed, 1);
  assert.deepEqual({ ...first.updates, ...second.updates }, first.updates);
});

test('manual GSC backfill is persisted, report requests are cache-only, and reconnecting with the same token cannot read it', async (t) => {
  const { db } = await import('../src/core/db');
  const { user, taskRun } = await import('../src/config/db/schema');
  const userId = 'sync-test-operator';
  await db().insert(user).values({
    id: userId,
    email: 'sync-fixture@example.test',
    name: 'Fixture',
  });
  const { configureGoogle, disconnectGoogle, startGoogle, finishGoogle } =
    await import('../src/server/traffic/google-connection');
  const { currentGoogleGeneration, getSyncedGoogleHistory } =
    await import('../src/server/traffic/google-sync-reports');
  const reports =
    await import('../src/server/admin/handlers/analytics-google-traffic');
  const { runSync } = await import('../src/server/traffic/google-sync');
  const callback = 'https://example.test/api/traffic-google/callback';
  const actor = 'fixture-session';
  const calls: Record<string, unknown>[] = [];
  const provider = t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({
          access_token: 'fixture-access-token',
          token_type: 'Bearer',
          refresh_token: 'same-fixture-refresh-token',
          scope: 'https://www.googleapis.com/auth/webmasters.readonly',
        });
      }
      if (
        url ===
        'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect'
      ) {
        return Response.json({
          inspectionResult: { indexStatusResult: { verdict: 'PASS' } },
        });
      }
      if (
        url ===
        'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.test/searchAnalytics/query'
      ) {
        const input = JSON.parse(String(init.body));
        calls.push(input);
        return Response.json({ rows: [] });
      }
      assert.fail(`Unexpected fixture URL: ${url}`);
    }
  );
  const connect = async () => {
    const redirect = new URL(await startGoogle('gsc', actor, callback));
    await finishGoogle(
      new URLSearchParams({
        state: redirect.searchParams.get('state')!,
        code: 'fixture-code',
      }),
      actor,
      callback
    );
  };
  await configureGoogle('gsc', {
    clientId: '333-sync-fixture.apps.googleusercontent.com',
    clientSecret: ['GOCSPX', 'unit-test-not-a-secret'].join('-'),
    property: 'sc-domain:example.test',
  });
  await connect();
  await runSync('gsc', 'schedule', userId, 0);
  const status = await runSync('gsc', 'backfill', userId);
  assert.equal(status.state, 'success');
  assert.equal(status.hours, 0);
  assert.equal(status.nextRun, null);
  assert.ok(status.lastSuccess);
  assert.ok(
    calls.some(
      (query) =>
        query.rowLimit === 90 &&
        query.aggregationType === 'byPage' &&
        query.dataState === 'final' &&
        (Date.parse(String(query.endDate)) -
          Date.parse(String(query.startDate))) /
          86_400_000 ===
          89
    )
  );
  assert.deepEqual((await getSyncedGoogleHistory('gsc'))?.rows, []);

  async function read(query = 'view=search&group=%2F') {
    const url = new URL(`https://example.test/admin?${query}`);
    const handler = {
      search: reports.search,
      search_summary: reports.searchSummary,
      history: reports.history,
    }[url.searchParams.get('view') as 'search' | 'search_summary' | 'history'];
    const response = await handler({
      request: new Request(url),
      actor: { userId, permissions: ['admin.analytics.traffic.read'] },
      params: {},
    });
    return (await response.json()).data;
  }
  const before = provider.mock.callCount();
  assert.equal((await read()).inspection.verdict, 'PASS');
  const { googleReportPaths } =
    await import('../src/server/traffic/google-site');
  const summary = await read('view=search_summary');
  assert.equal(summary.status, 'ok');
  assert.equal(summary.pages.length, googleReportPaths.length);
  assert.deepEqual(
    summary.pages.map((page: { path: string }) => page.path),
    googleReportPaths
  );
  for (const page of summary.pages) {
    assert.equal(page.performance.status, 'empty');
    assert.equal(page.inspection.status, 'ok');
  }
  assert.deepEqual(summary.history.rows, []);
  assert.deepEqual(await read('view=history&provider=gsc'), {
    status: 'empty',
    provider: 'gsc',
  });

  const generation = await currentGoogleGeneration('gsc');
  assert.ok(generation);
  async function saveSnapshot(snapshot: Record<string, unknown>) {
    const now = Date.now();
    const claim = await store.claimSync(
      'gsc',
      generation!,
      'summary-fixture',
      now,
      false,
      1000
    );
    assert.ok(claim);
    assert.equal(await store.finishSync(claim, 'success', now, snapshot), true);
  }
  await saveSnapshot({
    historyAttemptAt: Date.now(),
    inspectionAttemptAt: Date.now(),
  });
  assert.equal((await read('view=search_summary')).status, 'unavailable');
  const period = {
    start: '2026-11-21',
    end: '2026-12-18',
    metrics: { clicks: 2, impressions: 10, ctr: 0.2, position: 1 },
    totalsStatus: 'ok',
    queriesStatus: 'ok',
  };
  const cachedHistory = {
    collectedAt: Date.now(),
    startDate: '2026-09-21',
    endDate: '2026-12-19',
    partial: false,
    rows: [
      { day: '2026-12-19', clicks: 1, impressions: 4 },
      { day: '2026-12-17', clicks: 2, impressions: 10 },
    ],
  };
  const sections = {
    'gsc:performance:/': {
      status: 'ok',
      current: period,
      previous: { ...period, start: '2026-10-24', end: '2026-11-20' },
      queries: Array.from({ length: 101 }, (_, i) => ({
        query: `detail-${i}`,
      })),
    },
    'gsc:inspection:/pricing': { status: 'permission_denied' },
  };
  await saveSnapshot({ ...sections });
  const partial = await read('view=search_summary');
  assert.equal(partial.history, null);
  assert.deepEqual(
    partial.pages.find((page: { path: string }) => page.path === '/'),
    {
      path: '/',
      performance: {
        status: 'ok',
        current: period,
        previous: sections['gsc:performance:/'].previous,
        queryCount: 101,
      },
      inspection: { status: 'unavailable' },
    }
  );
  assert.deepEqual(
    partial.pages.find((page: { path: string }) => page.path === '/pricing'),
    {
      path: '/pricing',
      performance: { status: 'unavailable' },
      inspection: { status: 'permission_denied' },
    }
  );
  assert.doesNotMatch(JSON.stringify(partial), /"queries"|detail-0/);
  assert.equal((await read()).performance.queries.length, 101);
  assert.equal((await read('view=history&provider=gsc')).status, 'unavailable');

  await saveSnapshot({
    ...sections,
    history: { ...cachedHistory, rows: [{ day: 'invalid' }] },
  });
  assert.equal((await read('view=search_summary')).history, null);
  assert.equal((await read('view=history&provider=gsc')).status, 'unavailable');

  await saveSnapshot({
    ...sections,
    history: { ...cachedHistory, provider: 'gsc' },
  });
  const history = { ...cachedHistory, rows: [...cachedHistory.rows].reverse() };
  assert.deepEqual((await read('view=search_summary')).history, history);
  assert.deepEqual(await read('view=history&provider=gsc'), {
    status: 'ok',
    provider: 'gsc',
    history,
  });
  assert.equal(provider.mock.callCount(), before);
  await disconnectGoogle('gsc');
  assert.equal((await read()).status, 'not_configured');
  assert.equal((await read('view=search_summary')).status, 'not_configured');
  assert.equal(
    (await read('view=history&provider=gsc')).status,
    'not_configured'
  );
  assert.equal(await getSyncedGoogleHistory('gsc'), null);
  await connect();
  const reconnected = provider.mock.callCount();
  assert.equal((await read()).status, 'unavailable');
  assert.equal((await read('view=search_summary')).status, 'unavailable');
  assert.equal((await read('view=history&provider=gsc')).status, 'unavailable');
  assert.equal(await getSyncedGoogleHistory('gsc'), null);
  assert.equal(provider.mock.callCount(), reconnected);
  const runs = await db().select().from(taskRun);
  const own = runs.find(
    (run: { userId: string | null }) => run.userId === userId
  );
  assert.equal(own.status, 'success');
  assert.equal(own.parameters, '{"mode":"backfill"}');
  assert.doesNotMatch(
    JSON.stringify(runs),
    /fixture-access-token|same-fixture-refresh-token|example.test/
  );
});

test('legacy GSC snapshots survive starting and cancelling reauthorization, but not a successful replacement', async (t) => {
  const { startGoogle, finishGoogle } =
    await import('../src/server/traffic/google-connection');
  const { getSyncedSearchReport } =
    await import('../src/server/traffic/google-sync-reports');
  const { readPrivateConfig, saveConfigs } =
    await import('../src/modules/config/service');
  const { createHash } = await import('node:crypto');
  const { googleSiteOrigin } =
    await import('../src/server/traffic/google-site');
  const key = 'traffic_google_gsc_secret';
  const callback = 'https://example.test/api/traffic-google/callback';
  const actor = 'fixture-session';
  const client = {
    clientId: '333-sync-fixture.apps.googleusercontent.com',
    clientSecret: ['GOCSPX', 'unit-test-not-a-secret'].join('-'),
    property: 'sc-domain:example.test',
  };
  const refreshToken = 'same-fixture-refresh-token';
  const binding = createHash('sha256')
    .update(
      JSON.stringify([
        'gsc',
        googleSiteOrigin(),
        new URL(callback).origin,
        client.property,
        client.clientId,
        'managed-client',
      ])
    )
    .digest('base64url');
  await saveConfigs(
    {
      [key]: JSON.stringify({
        provider: 'gsc',
        client,
        connection: { binding, refreshToken },
      }),
    },
    { name: key, expected: (await readPrivateConfig(key)).stored }
  );
  const { stored } = await readPrivateConfig(key);
  assert.ok(stored);
  const legacyGeneration = createHash('sha256')
    .update(
      JSON.stringify([
        'managed',
        'gsc',
        googleSiteOrigin(),
        client.property,
        client.clientId,
        client.clientSecret,
        stored,
      ])
    )
    .digest('hex');
  const now = Date.now();
  const claim = await store.claimSync(
    'gsc',
    legacyGeneration,
    'legacy-cache',
    now,
    false,
    1000
  );
  assert.ok(claim);
  assert.equal(
    await store.finishSync(claim, 'success', now, {
      'gsc:performance:/': { status: 'empty' },
    }),
    true
  );

  const begin = async () => {
    const url = new URL(await startGoogle('gsc', actor, callback));
    return url.searchParams.get('state')!;
  };
  const read = () => getSyncedSearchReport('/');
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      assert.equal(
        (await read()).status,
        'ok',
        'the consumed callback lock must not hide snapshots'
      );
      return Response.json({
        access_token: 'fixture-access-token',
        token_type: 'Bearer',
        refresh_token: refreshToken,
        scope: 'https://www.googleapis.com/auth/webmasters.readonly',
      });
    }
    assert.equal(
      url,
      'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.test/searchAnalytics/query'
    );
    return Response.json({ rows: [] });
  });
  assert.equal((await read()).status, 'ok');
  const state = await begin();
  assert.notEqual((await readPrivateConfig(key)).stored, stored);
  assert.equal(
    (await read()).status,
    'ok',
    'pending reauthorization must keep the legacy cache'
  );
  await assert.rejects(
    finishGoogle(
      new URLSearchParams({ state, error: 'access_denied' }),
      actor,
      callback
    ),
    /authorization_failed/
  );
  assert.equal((await read()).status, 'ok');
  assert.equal(fetch.mock.callCount(), 0);

  await finishGoogle(
    new URLSearchParams({ state: await begin(), code: 'fixture-code' }),
    actor,
    callback
  );
  assert.equal((await read()).status, 'unavailable');
});

test('GA4 persists native 90-day history and retains the last good sessions when that section fails', async (t) => {
  const { db } = await import('../src/core/db');
  const { user } = await import('../src/config/db/schema');
  const userId = 'sync-ga-test-operator';
  await db()
    .insert(user)
    .values({ id: userId, email: 'ga-fixture@example.test', name: 'Fixture' });
  const values = {
    GA4_PROPERTY_ID: '12345',
    GA4_CLIENT_ID: 'test-ga-client',
    GA4_CLIENT_SECRET: 'test-ga-fixture-not-a-secret',
    GA4_REFRESH_TOKEN: 'test-ga-refresh-fixture',
  };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const { runSync } = await import('../src/server/traffic/google-sync');
  const { getSyncedGaReport, getSyncedGoogleHistory, getSyncedHistoryReport } =
    await import('../src/server/traffic/google-sync-reports');
  let sessionsUnavailable = false;
  let refreshes = 0;
  const mock = t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        refreshes++;
        const response = Response.json({
          access_token: 'test-ga-access-token',
          token_type: 'Bearer',
        });
        // A network response is a one-shot stream, not a reusable template.
        response.clone = () => {
          throw new Error('stream unavailable');
        };
        return response;
      }
      assert.equal(
        url,
        'https://analyticsdata.googleapis.com/v1beta/properties/12345:runReport'
      );
      const body = JSON.parse(String(init.body));
      const { dimensions: dimensionHeaders, metrics: metricHeaders } = body;
      const [first] = dimensionHeaders;
      if (first.name === 'date') {
        assert.deepEqual(body.dateRanges, [
          { startDate: '90daysAgo', endDate: 'yesterday' },
        ]);
        assert.deepEqual(
          body.dimensionFilter.filter.stringFilter.value,
          'example.test'
        );
        return Response.json({
          dimensionHeaders,
          metricHeaders,
          rowCount: 2,
          metadata: { subjectToThresholding: true },
          rows: [
            {
              dimensionValues: [{ value: '20261219' }],
              metricValues: [{ value: '17' }],
            },
            {
              dimensionValues: [{ value: '20261217' }],
              metricValues: [{ value: '3' }],
            },
          ],
        });
      }
      assert.deepEqual(
        dimensionHeaders.map(({ name }: { name: string }) => name),
        ['sessionSource', 'sessionMedium', 'landingPage']
      );
      if (sessionsUnavailable) return new Response(null, { status: 503 });
      const landing =
        body.dimensionFilter.andGroup.expressions[1].filter.inListFilter
          .values[0];
      return Response.json({
        dimensionHeaders,
        metricHeaders,
        rows: [
          {
            dimensionValues: ['google', 'organic', landing].map((value) => ({
              value,
            })),
            metricValues: [{ value: '17' }],
          },
        ],
      });
    }
  );
  const first = await runSync('ga4', 'backfill', userId);
  assert.equal(first.state, 'partial');
  assert.equal(refreshes, 1);
  const legacyHistory = await getSyncedGoogleHistory('ga4');
  assert.ok(legacyHistory);
  assert.equal(legacyHistory.partial, true);
  assert.deepEqual(legacyHistory.rows, [
    { day: '2026-12-19', sessions: 17 },
    { day: '2026-12-17', sessions: 3 },
  ]);
  const allCalls = mock.mock.callCount();
  assert.deepEqual(await getSyncedHistoryReport('ga4'), {
    status: 'ok',
    provider: 'ga4',
    history: {
      collectedAt: legacyHistory.collectedAt,
      startDate: '90daysAgo',
      endDate: 'yesterday',
      partial: true,
      rows: [...legacyHistory.rows].reverse(),
    },
  });
  const report = await getSyncedGaReport('24h', '/');
  assert.equal(report.status, 'ready');
  assert.equal(report.sessions.status, 'ready');
  assert.equal(mock.mock.callCount(), allCalls);
  sessionsUnavailable = true;
  const partial = await runSync('ga4', 'sync', userId);
  assert.equal(partial.state, 'error');
  assert.equal(partial.lastSuccess, first.lastSuccess);
  assert.deepEqual(await getSyncedGaReport('24h', '/'), report);
});
