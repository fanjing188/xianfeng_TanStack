import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import {
  generateSQLiteDrizzleJson,
  generateSQLiteMigration,
} from 'drizzle-kit/api';

import type { CrawlerRelease } from '../src/config/crawler-releases';

Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file::memory:',
  DATABASE_AUTH_TOKEN: '',
  DB_SINGLETON_ENABLED: 'true',
  NODE_ENV: 'test',
  VITE_APP_URL: 'https://studio.example',
});

const { db } = await import('../src/core/db');
const {
  trafficHourlyStat,
  trafficVisitLog,
  order,
  user,
  promotionReservation,
} = await import('../src/config/db/schema');
const { getTrafficGrowth, InvalidGrowthBucket } =
  await import('../src/modules/traffic/growth');
const client = db().$client;
const ddl = await generateSQLiteMigration(
  await generateSQLiteDrizzleJson({}),
  await generateSQLiteDrizzleJson({
    trafficHourlyStat,
    trafficVisitLog,
    order,
    user,
    promotionReservation,
  })
);
await client.executeMultiple(ddl.join('\n'));
after(() => client.close());
afterEach(async () => {
  await db().delete(trafficHourlyStat);
  await db().delete(user);
  await db().delete(promotionReservation);
});

const now = Date.parse('2026-12-20T14:37:00Z');
const hour = '2026-12-20T14:00:00.000Z';
const priorHour = '2026-12-20T13:00:00.000Z';
const before = '2026-12-18T14:00:00.000Z';
const dayBefore = '2026-12-19T14:00:00.000Z';
let id = 0;
function observation(
  hourBucket: string,
  pathGroup: string,
  sourceHost: string,
  trafficClass: string,
  requests: number,
  uniqueVisitors = 0
) {
  return {
    id: String(++id),
    hourBucket,
    pathGroup,
    sourceHost,
    trafficClass,
    requests,
    uniqueVisitors,
    country: 'US',
    botFamily: '',
    deviceType: 'desktop',
    engagedVisitors: 0,
    status2xx: requests,
    status3xx: 0,
    status4xx: 0,
    status5xx: 0,
    updatedAt: hourBucket,
  };
}

test('growth windows are contiguous UTC buckets for all supported ranges and sparse when no rows exist', async (t) => {
  t.mock.method(Date, 'now', () => now);
  for (const [range, requested, granularity, hours] of [
    ['24h', undefined, 'hour', 24],
    ['7d', undefined, 'day', 168],
    ['7d', 'hour', 'hour', 168],
    ['30d', undefined, 'day', 720],
    ['90d', undefined, 'day', 2160],
  ] as const) {
    const result = await getTrafficGrowth({ range, granularity: requested });
    assert.equal(result.granularity, granularity);
    assert.equal(
      result.until,
      granularity === 'hour'
        ? '2026-12-20T15:00:00.000Z'
        : '2026-12-21T00:00:00.000Z'
    );
    assert.equal(
      Date.parse(result.until) - Date.parse(result.since),
      hours * 3_600_000
    );
    assert.equal(result.previousUntil, result.since);
    assert.equal(
      Date.parse(result.previousUntil) - Date.parse(result.previousSince),
      hours * 3_600_000
    );
    assert.equal(result.hasPreviousData, false);
    assert.deepEqual(result.series, []);
    assert.deepEqual(result.sources, []);
  }
});

test('observed buckets aggregate dimensions, registrations, reservations and source landing shares', async (t) => {
  t.mock.method(Date, 'now', () => now);
  const google = 'google.com';
  await db()
    .insert(trafficHourlyStat)
    .values([
      observation(priorHour, '/pricing', google, 'human_engaged', 3, 2),
      observation(hour, '/pricing', google, 'human_passive', 5, 3),
      observation(hour, '/', google, 'human_engaged', 4, 2),
      observation(hour, '/blog', google, 'human_passive', 2, 1),
      observation(hour, '/', 'email', 'human_passive', 1, 1),
      observation(hour, '/', '', 'bot_search', 6),
      observation(hour, '/', '', 'bot_ai', 7),
      observation(hour, '/', '', 'bot_automated', 8),
      observation(
        '2026-12-21T00:00:00.000Z',
        '/',
        google,
        'human_engaged',
        90,
        90
      ),
    ]);
  const account = (
    key: string,
    at: string,
    type: string,
    utmSource: string,
    referrer = ''
  ) => ({
    id: key,
    name: key,
    email: key + '@example.com',
    createdAt: new Date(at),
    type,
    utmSource,
    referrer,
  });
  await db()
    .insert(user)
    .values([
      account('account-1', hour, 'user', ' GOOGLE '),
      account(
        'account-2',
        hour,
        'user',
        '',
        'https://www.google.com/private-query?token=fixture'
      ),
      account('account-3', hour, 'api', 'google'),
      account('account-4', before, 'user', 'email'),
    ]);
  await db()
    .insert(promotionReservation)
    .values([
      {
        id: 'held',
        campaign: 'free',
        owner: 'a',
        cost: 1,
        created: hour,
        state: 'held',
        data: '{}',
      },
      {
        id: 'success',
        campaign: 'free',
        owner: 'b',
        cost: 1,
        created: hour,
        state: 'success',
        data: '{}',
      },
      {
        id: 'failed',
        campaign: 'free',
        owner: 'c',
        cost: 1,
        created: hour,
        state: 'failed',
        data: '{}',
      },
      {
        id: 'paid',
        campaign: 'paid',
        owner: 'd',
        cost: 1,
        created: hour,
        state: 'success',
        data: '{}',
      },
    ]);
  const site = await getTrafficGrowth({ range: '7d' });
  assert.deepEqual(site.topSources, [google, 'email']);
  assert.deepEqual(site.topPages, ['/pricing', '/', '/blog']);
  assert.deepEqual(site.series, [
    {
      bucket: '2026-12-20',
      requests: 36,
      humanTotal: 15,
      humanEngaged: 7,
      humanPassive: 8,
      humanVisitors: 9,
      botSearch: 6,
      botAi: 7,
      botOther: 8,
      signups: 2,
      guestTrials: 2,
      byChannel: {
        search: 14,
        ai: 0,
        social: 0,
        referral: 0,
        email: 1,
        internal: 0,
        unknown: 0,
      },
      bySource: { [google]: 14, email: 1, __other__: 0 },
      byPage: { '/pricing': 8, '/': 5, '/blog': 2, __other__: 0 },
    },
  ]);
  assert.deepEqual(site.sources[0], {
    sourceHost: google,
    channel: 'search',
    requests: 14,
    humanTotal: 14,
    humanEngaged: 7,
    previousHumanTotal: null,
    deltaHuman: null,
    deltaRate: null,
    topLandings: [
      { pathGroup: '/pricing', humanTotal: 8, share: 8 / 14 },
      { pathGroup: '/', humanTotal: 4, share: 4 / 14 },
    ],
    signups: 2,
  });
  assert.equal(
    site.sources.find((source) => source.sourceHost === 'email')?.signups,
    1
  );
  const siteDrill = await getTrafficGrowth({
    range: '7d',
    bucket: '2026-12-20',
  });
  assert.equal(siteDrill.sources[0]?.signups, 2);
  assert.equal(
    siteDrill.sources.find((source) => source.sourceHost === 'email')?.signups,
    0
  );
  assert.doesNotMatch(
    JSON.stringify(site),
    /account-\d|private-query|example.com|payments?|orders?/
  );
  const page = await getTrafficGrowth({ range: '24h', group: '/pricing' });
  assert.deepEqual(page.topPages, []);
  assert.deepEqual(
    page.series.map((point) => [point.bucket, point.humanTotal]),
    [
      [priorHour, 3],
      [hour, 5],
    ]
  );
  assert.ok(
    page.series.every(
      (point) =>
        point.signups === null &&
        point.guestTrials === null &&
        !('byPage' in point)
    )
  );
  assert.equal(page.sources[0]?.signups, null);
  assert.deepEqual(page.sources[0]?.topLandings, [
    { pathGroup: '/pricing', humanTotal: 8, share: 1 },
  ]);
});

test('growth separates internal page requests from direct visits and signup attribution', async (t) => {
  t.mock.method(Date, 'now', () => now);
  await db()
    .insert(trafficHourlyStat)
    .values([
      observation(hour, '/pricing', 'internal', 'human_engaged', 3),
      observation(hour, '/pricing', '', 'human_passive', 2),
    ]);
  await db()
    .insert(user)
    .values({
      id: 'internal-traffic-signup',
      email: 'internal-traffic-signup@example.test',
      name: 'Fixture signup',
      type: 'user',
      createdAt: new Date(hour),
      utmSource: 'internal',
      referrer: 'https://www.studio.example/pricing',
    });

  const result = await getTrafficGrowth({ range: '7d' });
  assert.equal(result.series[0]?.byChannel.internal, 3);
  assert.equal(result.series[0]?.byChannel.unknown, 2);
  assert.deepEqual(
    result.sources.map(({ channel, signups }) => [channel, signups]),
    [
      ['internal', 0],
      ['unknown', 1],
    ]
  );
});

test('daily and hourly drills compare the immediately preceding observed bucket in the same scope', async (t) => {
  t.mock.method(Date, 'now', () => now);
  await db()
    .insert(trafficHourlyStat)
    .values([
      observation(
        '2026-12-13T00:00:00.000Z',
        '/pricing',
        'google.com',
        'human_passive',
        3
      ),
      observation(before, '/pricing', 'google.com', 'human_engaged', 9),
      observation(dayBefore, '/pricing', 'google.com', 'human_engaged', 6),
      observation(hour, '/', 'google.com', 'human_engaged', 12),
      observation(hour, '/pricing', 'email', 'human_engaged', 2),
      observation(priorHour, '/pricing', '', 'suspected_bot', 1),
    ]);
  const full = await getTrafficGrowth({ range: '7d', group: '/pricing' });
  assert.equal(full.hasPreviousData, true);
  assert.deepEqual(
    full.sources
      .slice(0, 2)
      .map((row) => [
        row.sourceHost,
        row.previousHumanTotal,
        row.deltaHuman,
        row.deltaRate,
      ]),
    [
      ['google.com', 3, 12, 4],
      ['email', 0, 2, null],
    ]
  );
  const daily = await getTrafficGrowth({
    range: '7d',
    group: '/pricing',
    bucket: '2026-12-19',
  });
  assert.equal(daily.selectedBucket, '2026-12-19');
  assert.deepEqual(daily.series, full.series);
  assert.deepEqual(
    daily.sources.map((row) => [
      row.sourceHost,
      row.previousHumanTotal,
      row.deltaHuman,
      row.deltaRate,
    ]),
    [['google.com', 9, -3, -1 / 3]]
  );
  const sparse = await getTrafficGrowth({
    range: '7d',
    group: '/pricing',
    bucket: '2026-12-18',
  });
  assert.equal(sparse.hasPreviousData, false);
  assert.equal(sparse.sources[0]?.previousHumanTotal, null);
  const hourly = await getTrafficGrowth({
    range: '24h',
    group: '/pricing',
    bucket: hour,
  });
  assert.equal(hourly.hasPreviousData, true);
  assert.equal(hourly.sources[0]?.previousHumanTotal, 0);
  for (const bucket of [
    '2026-12-20',
    '2026-12-20T15:00:00.000Z',
    '2026-12-20T14:15:00.000Z',
    '2026-11-31T14:00:00.000Z',
  ]) {
    await assert.rejects(
      getTrafficGrowth({ range: '24h', bucket }),
      InvalidGrowthBucket
    );
  }
});

test('growth groups sources outside the window top five and caps the attribution table at 200', async (t) => {
  t.mock.method(Date, 'now', () => now);
  const rows = Array.from({ length: 205 }, (_, index) =>
    observation(
      hour,
      '/',
      `referrer-${index}.example`,
      'human_passive',
      index + 1
    )
  );
  for (let start = 0; start < rows.length; start += 30)
    await db()
      .insert(trafficHourlyStat)
      .values(rows.slice(start, start + 30));
  const growth = await getTrafficGrowth({ range: '24h' });
  assert.equal(growth.sourcesTruncated, true);
  assert.equal(growth.sources.length, 200);
  assert.deepEqual(
    growth.topSources,
    [204, 203, 202, 201, 200].map((i) => `referrer-${i}.example`)
  );
  assert.equal(growth.series[0]?.bySource.__other__, 20_100);
  assert.equal(growth.series[0]?.byChannel.referral, 21_115);
});

test('growth timeline returns only configured markers inside the window and applicable page group', async (t) => {
  t.mock.method(Date, 'now', () => now);
  const marks: CrawlerRelease[] = [
    {
      host: 'studio.example',
      path: '/pricing',
      at: hour,
      kind: 'release',
      revision: 'r2',
    },
    {
      host: 'studio.example',
      path: '/',
      at: before,
      kind: 'index_request',
      revision: 'first',
    },
    {
      host: 'studio.example',
      path: '/pricing',
      at: '2026-12-14T00:00:00Z',
      kind: 'release',
      revision: 'r1',
    },
    {
      host: 'studio.example',
      path: '/pricing',
      at: '2026-12-21T00:00:00Z',
      kind: 'release',
      revision: 'outside',
    },
    {
      host: 'studio.example',
      path: '/pricing',
      at: 'invalid',
      kind: 'release',
      revision: 'invalid',
    },
  ];
  const site = await getTrafficGrowth({ range: '7d' }, marks);
  assert.deepEqual(
    site.markers.map(({ bucket, kind, label }) => [bucket, kind, label]),
    [
      ['2026-12-14', 'release', 'r1'],
      ['2026-12-18', 'index_request', 'first'],
      ['2026-12-20', 'release', 'r2'],
    ]
  );
  const page = await getTrafficGrowth(
    { range: '24h', group: '/pricing' },
    marks
  );
  assert.deepEqual(page.markers, [
    { bucket: hour, at: hour, kind: 'release', path: '/pricing', label: 'r2' },
  ]);
});

test('today isolates UTC midnight, separates incomplete hours and excludes yesterday from totals', async (t) => {
  const {
    getTrafficOverview,
    getTrafficPages,
    getTrafficBots,
    getTrafficFunnel,
  } = await import('../src/modules/traffic/service');
  const midnight = Date.parse('2026-12-20T00:00:00Z');
  let time = midnight;
  t.mock.method(Date, 'now', () => time);
  const row = (offset: number, requests: number) =>
    observation(
      new Date(midnight + offset * 3600000).toISOString(),
      '/',
      'example.test',
      'human_engaged',
      requests
    );
  await db()
    .insert(trafficHourlyStat)
    .values([
      row(-24, 2),
      row(-23, 3),
      row(-22, 77),
      row(-1, 99),
      row(0, 4),
      row(1, 6),
      row(2, 111),
      row(3, 222),
    ]);
  const today = () => getTrafficOverview({ range: 'today' });
  const first = await today();
  assert.equal(first.series.length, 1);
  assert.equal(first.totals.requests, 4);
  assert.equal(first.todayComparison?.hours, 0);
  time += 2.5 * 3600000;
  const report = await today();
  assert.equal(report.since, '2026-12-20T00:00:00.000Z');
  assert.deepEqual(
    report.series.map((p) => p.humanEngaged),
    [4, 6, 111]
  );
  assert.equal(report.totals.requests, 121);
  assert.equal(report.topPages[0].requests, 121);
  assert.equal(report.todayComparison?.hours, 2);
  assert.equal(report.todayComparison?.currentHours, 2);
  assert.equal(report.todayComparison?.previousHours, 2);
  assert.equal(report.todayComparison?.previous.humanEngaged, 5);
  assert.deepEqual(report.todayComparison?.previousHumans, {
    '00': 2,
    '01': 3,
  });
  assert.equal((await getTrafficPages({ range: 'today' })).since, report.since);
  assert.equal((await getTrafficBots({ range: 'today' })).since, report.since);
  assert.equal(
    (await getTrafficFunnel({ range: 'today' })).steps.totalRequests,
    121
  );
  const growth = await getTrafficGrowth({ range: 'today' });
  assert.equal(growth.since, report.since);
  assert.equal(growth.granularity, 'hour');
  assert.equal(growth.series.length, 3);
  assert.equal(growth.previousSince, '2026-12-19T00:00:00.000Z');
  assert.equal(growth.previousUntil, '2026-12-19T02:00:00.000Z');
  assert.equal(growth.sources[0].humanTotal, 121);
  assert.equal(growth.sources[0].deltaHuman, 5);
  assert.equal(growth.sources[0].deltaRate, 1);
  await db()
    .insert(trafficHourlyStat)
    .values(
      observation(
        '2026-12-19T00:00:00.000Z',
        '/',
        'gone.example',
        'human_engaged',
        9
      )
    );
  const lost = (await getTrafficGrowth({ range: 'today' })).sources.find(
    (row) => row.sourceHost === 'gone.example'
  );
  assert.equal(lost?.deltaRate, -1);
  assert.equal(
    (await getTrafficOverview({ range: '24h' })).todayComparison,
    undefined
  );
  time = midnight + 24 * 3600000 - 1;
  const last = await today();
  assert.equal(last.series.length, 24);
  assert.equal(
    (await getTrafficGrowth({ range: 'today' })).hasPreviousData,
    false
  );
  assert.equal(last.todayComparison?.currentHours, 4);
  assert.equal(last.todayComparison?.previousHours, 3);
  time++;
  const reset = await today();
  assert.equal(reset.series.length, 1);
  assert.equal(reset.totals.requests, 0);
});

test('today payment attribution stops at the request instant and starts at midnight UTC', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { getPaymentAttribution, getDailyPaymentCounts } =
    await import('../src/modules/analytics/attribution');
  const report = await getPaymentAttribution('today');
  assert.equal(report.from, '2026-12-20T00:00:00.000Z');
  assert.equal(report.to, new Date(now).toISOString());
  const hourly = await getDailyPaymentCounts({ range: 'today' });
  assert.equal(hourly.from, report.from);
  assert.equal(hourly.granularity, 'hour');
});

test('today growth compares observed hours on the selected page before ranking sources', async (t) => {
  const midnight = Date.parse('2026-12-20T00:00:00Z');
  let time = midnight + 2.5 * 3_600_000;
  t.mock.method(Date, 'now', () => time);
  const pageRow = (
    offset: number,
    host: string,
    requests: number,
    path = '/pricing'
  ) =>
    observation(
      new Date(midnight + offset * 3_600_000).toISOString(),
      path,
      host,
      'human_passive',
      requests
    );
  await db()
    .insert(trafficHourlyStat)
    .values([
      pageRow(-24, 'a.example', 4),
      pageRow(-24, 'b.example', 2),
      pageRow(-23, 'b.example', 3),
      pageRow(-22, 'a.example', 500),
      pageRow(-24, 'a.example', 200, '/'),
      pageRow(0, 'a.example', 3),
      pageRow(1, 'b.example', 6),
      pageRow(2, 'a.example', 999),
    ]);
  const input = { range: 'today', group: '/pricing' } as const;
  const page = await getTrafficGrowth(input);
  assert.deepEqual(page.todayComparison, {
    hours: 2,
    currentHours: 2,
    previousHours: 2,
    previousHumans: { '00': 6, '01': 3 },
  });
  assert.equal(page.hasPreviousData, true);
  assert.equal(
    page.sources.find((row) => row.sourceHost === 'a.example')?.deltaRate,
    -0.25
  );
  assert.equal(
    (await getTrafficGrowth({ range: 'today' })).todayComparison,
    undefined
  );
  assert.equal(
    (await getTrafficGrowth({ ...input, bucket: '2026-12-20T00:00:00.000Z' }))
      .todayComparison,
    undefined
  );
  assert.equal(
    (await getTrafficGrowth({ ...input, range: '24h' })).todayComparison,
    undefined
  );
  time = midnight;
  assert.equal((await getTrafficGrowth(input)).todayComparison?.hours, 0);
  time = midnight + 4 * 3_600_000;
  const gap = await getTrafficGrowth(input);
  assert.equal(gap.hasPreviousData, false);
  assert.equal(gap.todayComparison?.currentHours, 3);
  assert.equal(gap.todayComparison?.previousHours, 3);
});
