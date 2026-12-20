import assert from 'node:assert/strict';
import test from 'node:test';

import { createSearchConsoleReader } from '../src/server/traffic/search-console';

const options = {
  origin: 'https://example.test',
  property: 'sc-domain:example.test',
  clientId: 'fixture-client',
  clientSecret: 'fixture-secret',
  refreshToken: 'fixture-refresh',
};
const clock = () => new Date('2026-12-19T01:30:00Z');

test('missing configuration and out-of-scope paths or properties never call transport', async () => {
  let calls = 0;
  const transport = async () => {
    calls++;
    throw new Error('Unexpected call');
  };
  const reader = createSearchConsoleReader(options, transport, clock);
  for (const path of [
    'https://example.test/pricing',
    '/pricing?x=1',
    '/zh/pricing',
    '/admin',
    '/other',
    '//example.test/pricing',
    '/pricing/',
  ]) {
    assert.equal((await reader(path)).status, 'invalid_path');
  }
  assert.equal(
    (
      await createSearchConsoleReader(
        { ...options, refreshToken: '' },
        transport,
        clock
      )('/')
    ).status,
    'not_configured'
  );
  for (const property of [
    'sc-domain:other.test',
    'https://other.test/',
    'https://example.test/pricing',
    'https://example.test/?x=1',
    'http://example.test/',
  ]) {
    assert.equal(
      (
        await createSearchConsoleReader(
          { ...options, property },
          transport,
          clock
        )('/')
      ).status,
      'invalid_config'
    );
  }
  assert.equal(calls, 0);
});

const tokenUrl = 'https://oauth2.googleapis.com/token';
const analyticsUrl =
  'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.test/searchAnalytics/query';
const inspectUrl =
  'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const target = 'https://example.test/pricing';

test('a domain inspection keeps the verdict when the optional crawl timestamp is blank or invalid', async () => {
  for (const lastCrawlTime of [null, '', 'not-a-timestamp']) {
    const reader = createSearchConsoleReader(
      options,
      (url, init) => {
        if (url === tokenUrl) return Response.json({ access_token: 'fixture' });
        if (url === inspectUrl) {
          assert.deepEqual(JSON.parse(String(init.body)), {
            inspectionUrl: target,
            siteUrl: options.property,
          });
          return Response.json({
            inspectionResult: {
              indexStatusResult: { verdict: 'NEUTRAL', lastCrawlTime },
            },
          });
        }
        assert.equal(url, analyticsUrl);
        return Response.json({ rows: [] });
      },
      clock
    );
    const result = await reader('/pricing');
    assert.equal(result.status, 'ok');
    assert.deepEqual(result.inspection, {
      status: 'ok',
      verdict: 'NEUTRAL',
      lastCrawlTime: null,
      checkedAt: clock().toISOString(),
    });
  }
});

test('inspection-only project configuration and quota failures do not imply a lost grant', async () => {
  for (const [error, status] of [
    [
      {
        status: 'PERMISSION_DENIED',
        details: [{ reason: 'SERVICE_DISABLED' }],
      },
      'unavailable',
    ],
    [{ errors: [{ reason: 'dailyLimitExceeded' }] }, 'quota_limited'],
    [{ status: 'PERMISSION_DENIED' }, 'permission_denied'],
  ] as const) {
    const reader = createSearchConsoleReader(
      {
        ...options,
        onInvalidGrant: () =>
          assert.fail('inspection must not invalidate OAuth'),
      },
      (url) => {
        if (url === tokenUrl) return Response.json({ access_token: 'fixture' });
        if (url === inspectUrl)
          return Response.json({ error }, { status: 403 });
        assert.equal(url, analyticsUrl);
        return Response.json({ rows: [{ keys: ['2026-12-16'] }] });
      },
      clock
    );
    const result = await reader('/pricing');
    assert.equal(result.status, 'ok');
    assert.equal(result.performance.status, 'ok');
    assert.deepEqual(result.inspection, { status });
  }
});

const row = (
  keys: string[],
  clicks: number,
  impressions: number,
  position: number
) => ({ keys, clicks, impressions, position });

test('fixed read-only requests pull exact page totals, queries and inspection for comparable finalized Pacific periods', async () => {
  const periods: Record<string, unknown>[] = [];
  let refreshes = 0;
  let inspections = 0;
  const reader = createSearchConsoleReader(
    options,
    async (url, init) => {
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'error');
      assert.ok(init.signal);
      const headers = new Headers(init.headers);
      if (url === tokenUrl) {
        refreshes++;
        assert.equal(headers.get('authorization'), null);
        assert.equal(
          headers.get('content-type'),
          'application/x-www-form-urlencoded'
        );
        assert.deepEqual(Object.fromEntries(init.body as URLSearchParams), {
          grant_type: 'refresh_token',
          client_id: options.clientId,
          client_secret: options.clientSecret,
          refresh_token: options.refreshToken,
          scope: 'https://www.googleapis.com/auth/webmasters.readonly',
        });
        return Response.json({
          access_token: 'fixture-bearer',
          expires_in: 3600,
        });
      }
      assert.equal(headers.get('authorization'), 'Bearer fixture-bearer');
      const body = JSON.parse(String(init.body));
      if (url === inspectUrl) {
        inspections++;
        assert.deepEqual(body, {
          inspectionUrl: target,
          siteUrl: options.property,
        });
        return Response.json({
          inspectionResult: {
            inspectionResultLink: 'https://untrusted.test/?secret=1',
            indexStatusResult: {
              verdict: 'PASS',
              lastCrawlTime: '2026-12-14T12:45:00Z',
            },
          },
        });
      }
      assert.equal(url, analyticsUrl);
      assert.equal(body.type, 'web');
      if (body.dimensions[0] === 'date') {
        assert.equal(body.endDate, '2026-12-18');
        return Response.json(
          body.dataState === 'all'
            ? { metadata: { firstIncompleteDate: '2026-12-17' } }
            : {
                rows: [
                  { keys: ['2026-12-18'] },
                  { keys: ['2026-12-16'] },
                  { keys: ['2026-10-20'] },
                ],
              }
        );
      }
      periods.push(body);
      assert.equal(body.dataState, 'final');
      assert.deepEqual(body.dimensionFilterGroups, [
        {
          filters: [
            { dimension: 'page', operator: 'equals', expression: target },
          ],
        },
      ]);
      assert.equal(body.aggregationType, 'byPage');
      assert.equal(body.rowLimit, body.dimensions.length === 1 ? 1 : 100);
      const current = body.endDate === '2026-12-16';
      return Response.json({
        rows:
          body.dimensions.length === 1
            ? [current ? row([target], 12, 200, 7.5) : row([target], 0, 100, 9)]
            : current
              ? [
                  row([target, 'current and previous'], 3, 20, 4),
                  row([target, 'new query'], 1, 9, 8),
                ]
              : [
                  row([target, 'current and previous'], 0, 40, 6),
                  row([target, 'previous only'], 0, 5, 9),
                ],
      });
    },
    clock
  );
  const report = await reader('/pricing');
  assert.equal(report.status, 'ok');
  if (report.status !== 'ok') return;
  const { performance, inspection } = report;
  assert.equal(performance.status, 'ok');
  if (performance.status !== 'ok') return;
  assert.deepEqual(performance.current, {
    start: '2026-11-19',
    end: '2026-12-16',
    metrics: { clicks: 12, impressions: 200, ctr: 0.06, position: 7.5 },
    totalsStatus: 'ok',
    queriesStatus: 'ok',
  });
  assert.deepEqual(performance.previous, {
    start: '2026-10-22',
    end: '2026-11-18',
    metrics: { clicks: 0, impressions: 100, ctr: 0, position: 9 },
    totalsStatus: 'ok',
    queriesStatus: 'ok',
  });
  assert.deepEqual(
    performance.queries.map(({ query, current, previous }) => [
      query,
      current?.clicks ?? null,
      previous?.clicks ?? null,
    ]),
    [
      ['current and previous', 3, 0],
      ['new query', 1, null],
      ['previous only', null, 0],
    ]
  );
  assert.deepEqual(inspection, {
    status: 'ok',
    verdict: 'PASS',
    checkedAt: clock().toISOString(),
    lastCrawlTime: '2026-12-14T12:45:00Z',
  });
  assert.equal(periods.length, 4);
  assert.deepEqual(
    periods
      .map(({ startDate, endDate, dimensions }) => [
        startDate,
        endDate,
        dimensions,
      ])
      .sort(),
    [
      ['2026-10-22', '2026-11-18', ['page']],
      ['2026-10-22', '2026-11-18', ['page', 'query']],
      ['2026-11-19', '2026-12-16', ['page']],
      ['2026-11-19', '2026-12-16', ['page', 'query']],
    ]
  );
  assert.equal(refreshes, 1);
  assert.equal(inspections, 1);
});

test('missing prior page rows never become zeros and inspection failure does not erase performance', async () => {
  const reader = createSearchConsoleReader(
    { ...options, property: `${options.origin}/` },
    async (url, init) => {
      if (url === tokenUrl)
        return Response.json({ access_token: 'fixture-bearer' });
      if (url === inspectUrl)
        return Response.json(
          { error: { message: 'fixture-inspection-private' } },
          { status: 429 }
        );
      assert.equal(
        url,
        'https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fexample.test%2F/searchAnalytics/query'
      );
      const body = JSON.parse(String(init.body));
      if (body.dimensions[0] === 'date')
        return Response.json({
          rows: [{ keys: ['2026-10-21'] }, { keys: ['2026-12-16'] }],
        });
      if (body.dimensions.length === 2)
        return Response.json(
          body.endDate === '2026-12-16'
            ? {
                rows: [
                  row(['https://example.test/other', 'wrong page'], 5, 90, 8),
                ],
              }
            : {}
        );
      return Response.json(
        body.endDate === '2026-12-16' ? { rows: [row([target], 0, 0, 0)] } : {}
      );
    },
    clock
  );
  const report = await reader('/pricing');
  assert.equal(report.status, 'ok');
  if (report.status !== 'ok' || report.performance.status !== 'ok')
    assert.fail('expected a usable final performance report');
  assert.equal(report.performance.current.end, '2026-12-16');
  assert.deepEqual(report.performance.current.metrics, {
    clicks: 0,
    impressions: 0,
    ctr: null,
    position: null,
  });
  assert.equal(report.performance.current.queriesStatus, 'unavailable');
  assert.equal(report.performance.previous.metrics, null);
  assert.equal(report.performance.previous.totalsStatus, 'empty');
  assert.deepEqual(report.performance.queries, []);
  assert.deepEqual(report.inspection, { status: 'quota_limited' });
  assert.doesNotMatch(
    JSON.stringify(report),
    /private|wrong page|fixture-bearer/
  );
});

test('revoked OAuth authorization is reported without exposing the provider description', async () => {
  let hits = 0;
  const reader = createSearchConsoleReader(
    options,
    async (url) => {
      assert.equal(url, tokenUrl);
      hits++;
      return Response.json(
        {
          error: 'invalid_grant',
          error_description: 'fixture-revoked-private',
        },
        { status: 400 }
      );
    },
    clock
  );
  const [pricing, root] = await Promise.all([reader('/pricing'), reader('/')]);
  for (const report of [pricing, root]) {
    assert.equal(report.status, 'ok');
    if (report.status !== 'ok')
      assert.fail('expected independently reported statuses');
    assert.deepEqual(report.performance, { status: 'permission_denied' });
    assert.deepEqual(report.inspection, { status: 'permission_denied' });
    assert.doesNotMatch(JSON.stringify(report), /fixture/);
  }
  assert.equal(hits, 1);
});

test('shows final metrics for a recently observed page without inventing a complete baseline', async () => {
  const totals = [] as string[];
  const reader = createSearchConsoleReader(
    options,
    async (url, init) => {
      if (url === tokenUrl)
        return Response.json({
          access_token: 'fixture-bearer',
          expires_in: 3600,
        });
      if (url === inspectUrl) return Response.json({ inspectionResult: {} });
      assert.equal(url, analyticsUrl);
      const body = JSON.parse(String(init.body));
      if (body.dimensions[0] === 'date')
        return Response.json({ rows: [{ keys: ['2026-12-16'] }] });
      if (body.dimensions.length === 2) return Response.json({});
      totals.push(body.endDate);
      return Response.json({ rows: [row([target], 2, 10, 5)] });
    },
    clock
  );
  const report = await reader('/pricing');
  if (report.status !== 'ok' || report.performance.status !== 'ok')
    assert.fail('expected final metrics');
  assert.equal(report.performance.current.metrics?.clicks, 2);
  assert.equal(report.performance.current.coverage, 'unconfirmed');
  assert.equal(
    report.performance.previous.totalsStatus,
    'insufficient_coverage'
  );
  assert.equal(report.performance.previous.metrics, null);
  assert.deepEqual(totals, ['2026-12-16']);
});

for (const hasSiteRows of [true, false]) {
  test(`date coverage ${hasSiteRows ? 'uses only canonical pages' : 'is empty with no canonical rows'}`, async () => {
    const probes: string[] = [];
    const periodEnds: string[] = [];
    const reader = createSearchConsoleReader(
      options,
      async (url, init) => {
        if (url === tokenUrl)
          return Response.json({ access_token: 'fixture-bearer' });
        if (url === inspectUrl) return Response.json({ inspectionResult: {} });
        assert.equal(url, analyticsUrl);
        const body = JSON.parse(String(init.body));
        if (body.dimensions[0] !== 'date') {
          periodEnds.push(body.endDate);
          return Response.json({});
        }
        probes.push(body.dataState);
        const filter = body.dimensionFilterGroups?.[0]?.filters?.[0];
        const matches =
          filter?.dimension === 'page' &&
          filter.operator === 'includingRegex' &&
          body.aggregationType === 'byPage'
            ? (page: string) => new RegExp(filter.expression).test(page)
            : () => true;
        const pages = [
          ['2026-10-01', 'https://blog.example.test/pricing'],
          ['2026-10-02', 'https://exampleXtest/pricing'],
          ['2026-10-03', 'https://example.test.other.test/pricing'],
          ['2026-12-17', 'https://other.test/https://example.test/pricing'],
          ['2026-12-18', 'https://other.test/pricing'],
        ];
        if (hasSiteRows) pages.push(['2026-12-16', target]);
        return Response.json({
          rows: pages
            .filter(([, page]) => matches(page))
            .map(([day]) => ({ keys: [day] })),
        });
      },
      clock
    );
    const report = await reader('/pricing');
    if (report.status !== 'ok') assert.fail('expected report');
    assert.deepEqual(probes.sort(), ['all', 'final']);
    if (hasSiteRows) {
      if (report.performance.status !== 'ok') assert.fail('expected coverage');
      assert.equal(report.performance.current.end, '2026-12-16');
      assert.equal(
        report.performance.previous.totalsStatus,
        'insufficient_coverage'
      );
      assert.deepEqual(periodEnds, ['2026-12-16', '2026-12-16']);
    } else {
      assert.deepEqual(report.performance, { status: 'empty' });
      assert.deepEqual(periodEnds, []);
    }
  });
}
