import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import {
  generateSQLiteDrizzleJson,
  generateSQLiteMigration,
} from 'drizzle-kit/api';

Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file::memory:',
  DATABASE_AUTH_TOKEN: '',
  DB_SINGLETON_ENABLED: 'true',
  NODE_ENV: 'test',
});

const { db } = await import('../src/core/db');
const { trafficHourlyStat } = await import('../src/config/db/schema');
const service = await import('../src/modules/traffic/service');
const client = db().$client;
const ddl = await generateSQLiteMigration(
  await generateSQLiteDrizzleJson({}),
  await generateSQLiteDrizzleJson({ trafficHourlyStat })
);
await client.executeMultiple(ddl.join('\n'));
after(() => client.close());
afterEach(async () => void (await db().delete(trafficHourlyStat)));

const fixtureNow = new Date('2026-12-19T17:36:22Z');
const current = '2026-12-19T17:00:00.000Z';
const since = '2026-12-18T18:00:00.000Z';
let fixtureId = 0;
function row(
  hourBucket: string,
  pathGroup: string,
  sourceHost: string,
  trafficClass: string,
  requests: number,
  country = 'US'
) {
  return {
    id: String(++fixtureId),
    hourBucket,
    pathGroup,
    sourceHost,
    trafficClass,
    requests,
    country,
    botFamily: 'fixture-family',
    deviceType: 'desktop',
    uniqueVisitors: 0,
    engagedVisitors: 0,
    status2xx: requests,
    status3xx: 0,
    status4xx: 0,
    status5xx: 0,
    updatedAt: current,
  };
}

function counts(
  humanTotal: number,
  humanEngaged: number,
  botSearch: number,
  botAi: number,
  other: number
) {
  return {
    requests: humanTotal + botSearch + botAi + other,
    humanTotal,
    humanEngaged,
    botSearch,
    botAi,
    other,
  };
}

test('traffic page reports keep all page totals and scope the sparse hourly and source rollups', async (t) => {
  t.mock.method(Date, 'now', () => fixtureNow.getTime());
  const pricing = '/pricing';
  const google = 'google.com';
  await db()
    .insert(trafficHourlyStat)
    .values([
      row(since, pricing, google, 'human_passive', 2),
      row(since, pricing, google, 'human_engaged', 3),
      row(since, pricing, google, 'human_passive', 1, 'GB'),
      row(since, '/', google, 'bot_search', 4),
      row(current, pricing, '', 'bot_ai', 5),
      row(current, pricing, '', 'bot_preview', 6),
      row(current, pricing, '', 'suspected_bot', 7),
      row(current, '/', 'email', 'human_passive', 2),
      row(current, '/', 'email', 'bot_automated', 1),
      row(current, '/llms.txt', '', 'bot_ai', 1),
      row(current, '/blog', 'empty.example', 'human_passive', 0),
      row(
        '2026-12-19T16:00:00.000Z',
        pricing,
        'empty.example',
        'human_passive',
        0
      ),
      row(
        '2026-12-18T17:00:00.000Z',
        pricing,
        'before.example',
        'human_passive',
        100
      ),
      row(
        '2026-12-19T18:00:00.000Z',
        pricing,
        'future.example',
        'human_passive',
        100
      ),
    ]);

  const all = await service.getTrafficPages({ range: '24h' });
  assert.deepEqual(all, {
    range: '24h',
    since,
    until: '2026-12-19T18:00:00.000Z',
    pages: [
      { pathGroup: pricing, ...counts(6, 3, 0, 5, 13) },
      { pathGroup: '/', ...counts(2, 0, 4, 0, 1) },
      { pathGroup: '/llms.txt', ...counts(0, 0, 0, 1, 0) },
    ],
    hours: [
      {
        bucket: since,
        humanVisitors: 0,
        pathGroup: '*',
        ...counts(6, 3, 4, 0, 0),
      },
      {
        bucket: current,
        humanVisitors: 0,
        pathGroup: '*',
        ...counts(2, 0, 0, 6, 14),
      },
    ],
    sources: [
      { sourceHost: '', ...counts(0, 0, 0, 6, 13) },
      { sourceHost: google, ...counts(6, 3, 4, 0, 0) },
      { sourceHost: 'email', ...counts(2, 0, 0, 0, 1) },
    ],
    sourcesTruncated: false,
    channelHours: [
      { bucket: since, sourceHost: google, humanTotal: 6 },
      { bucket: current, sourceHost: 'email', humanTotal: 2 },
    ],
  });

  const selected = await service.getTrafficPages({
    range: '24h',
    group: pricing,
  });
  assert.deepEqual(selected.pages, all.pages);
  assert.deepEqual(selected.hours, [
    {
      bucket: since,
      humanVisitors: 0,
      pathGroup: pricing,
      ...counts(6, 3, 0, 0, 0),
    },
    {
      bucket: current,
      humanVisitors: 0,
      pathGroup: pricing,
      ...counts(0, 0, 0, 5, 13),
    },
  ]);
  assert.deepEqual(selected.sources, [
    { sourceHost: '', ...counts(0, 0, 0, 5, 13) },
    { sourceHost: google, ...counts(6, 3, 0, 0, 0) },
  ]);
  assert.deepEqual(selected.channelHours, [all.channelHours[0]]);
  const unobserved = await service.getTrafficPages({
    range: '24h',
    group: '/robots.txt',
  });
  assert.deepEqual(unobserved, {
    range: '24h',
    since,
    until: '2026-12-19T18:00:00.000Z',
    pages: all.pages,
    hours: [],
    sources: [],
    sourcesTruncated: false,
    channelHours: [],
  });
});

test('traffic overview includes only the hours covered by its series', async (t) => {
  t.mock.method(Date, 'now', () => fixtureNow.getTime());
  await db()
    .insert(trafficHourlyStat)
    .values([
      row(since, '/', 'start.example', 'human_passive', 2),
      row(current, '/', 'current.example', 'human_passive', 3),
      row(
        '2026-12-19T18:00:00.000Z',
        '/pricing',
        'future.example',
        'human_passive',
        100
      ),
    ]);

  const report = await service.getTrafficOverview({ range: '24h' });
  assert.equal(report.since, since);
  assert.equal(report.totals.requests, 5);
  assert.equal(
    report.series.reduce((total, hour) => total + hour.humanPassive, 0),
    5
  );
  assert.deepEqual(
    report.topPages.map(({ pathGroup }) => pathGroup),
    ['/']
  );
});

test('traffic source cap preserves totals and limits hourly channels to returned sources', async (t) => {
  t.mock.method(Date, 'now', () => fixtureNow.getTime());
  const fixtures = Array.from({ length: 201 }, (_, n) =>
    row(
      current,
      '/',
      `s${String(n).padStart(3, '0')}.example`,
      'human_passive',
      1
    )
  );
  // A second country contributes to the same displayed source, not another slot.
  fixtures.push(
    row(current, '/', fixtures[200].sourceHost, 'human_engaged', 2, 'GB')
  );
  await db().insert(trafficHourlyStat).values(fixtures);

  const report = await service.getTrafficPages({ range: '30d' });
  assert.equal(report.since, '2026-11-19T18:00:00.000Z');
  assert.deepEqual(report.pages, [
    { pathGroup: '/', ...counts(203, 2, 0, 0, 0) },
  ]);
  assert.equal(report.sourcesTruncated, true);
  assert.equal(report.sources.length, 200);
  assert.deepEqual(report.sources[0], {
    sourceHost: 's200.example',
    ...counts(3, 2, 0, 0, 0),
  });
  assert.equal(report.sources.at(-1)?.sourceHost, 's198.example');
  assert.equal(report.channelHours.length, 200);
  assert.deepEqual(report.channelHours.at(-1), {
    bucket: current,
    sourceHost: 's200.example',
    humanTotal: 3,
  });
  assert.ok(
    !report.channelHours.some((item) => item.sourceHost === 's199.example')
  );

  const { eq } = await import('drizzle-orm');
  await db()
    .delete(trafficHourlyStat)
    .where(eq(trafficHourlyStat.sourceHost, 's199.example'));
  const exact = await service.getTrafficPages({ range: '30d' });
  assert.equal(exact.sources.length, 200);
  assert.equal(exact.sourcesTruncated, false);
});

test('lifecycle starts at observed hour, compares equal windows and does not infer launch or fill missing pages', async (t) => {
  t.mock.method(Date, 'now', () => fixtureNow.getTime());
  await db()
    .insert(trafficHourlyStat)
    .values([
      row(
        '2026-12-01T00:00:00.000Z',
        '/pricing',
        'google.com',
        'bot_search',
        3
      ),
      row(
        '2026-12-01T01:00:00.000Z',
        '/pricing',
        'google.com',
        'human_passive',
        5
      ),
      row(
        '2026-12-01T01:00:00.000Z',
        '/pricing',
        'chatgpt.com',
        'human_engaged',
        2
      ),
      row('2026-12-07T23:00:00.000Z', '/pricing', 'chatgpt.com', 'bot_ai', 1),
      row(
        '2026-12-08T00:00:00.000Z',
        '/pricing',
        'bing.com',
        'human_engaged',
        9
      ),
      row('2026-12-19T17:00:00.000Z', '/', '', 'human_engaged', 3),
      row('2026-12-19T19:00:00.000Z', '/', '', 'human_engaged', 999),
      row(current, '/account', '', 'human_engaged', 99),
    ]);
  const { getPageLifecycle } = await import('../src/modules/traffic/lifecycle');
  const a = await getPageLifecycle(7);
  assert.equal(a.rows.length, 2);
  const p = a.rows.find((r) => r.pathGroup === '/pricing')!;
  assert.equal(p.requests, 11);
  assert.equal(p.humanTotal, 7);
  assert.equal(p.humanEngaged, 2);
  assert.equal(p.botSearch, 3);
  assert.equal(p.botAi, 1);
  assert.equal(p.firstHour, '2026-12-01T00:00:00.000Z');
  assert.equal(p.firstHuman, '2026-12-01T01:00:00.000Z');
  assert.equal(p.firstAi, '2026-12-07T23:00:00.000Z');
  assert.equal(p.complete, true);
  assert.equal(p.topSource, 'google.com');
  assert.equal(p.searchReferrals, 5);
  assert.equal(p.aiReferrals, 2);
  const home = a.rows.find((r) => r.pathGroup === '/')!;
  assert.equal(home.complete, false);
  assert.equal(home.requests, 3);
  assert.equal(home.firstSearch, null);
  assert.equal(home.topSource, '');
  assert.equal(
    (await getPageLifecycle(14)).rows.find((r) => r.pathGroup === '/pricing')!
      .requests,
    20
  );
});
test('hour visitor estimates and leading source include only human rows', async (t) => {
  t.mock.method(Date, 'now', () => fixtureNow.getTime());
  await db()
    .insert(trafficHourlyStat)
    .values([
      {
        ...row(current, '/', 'chatgpt.com', 'human_engaged', 6),
        uniqueVisitors: 2,
      },
      {
        ...row(current, '/', 'google.com', 'bot_search', 50),
        uniqueVisitors: 49,
      },
    ]);
  const r = await service.getTrafficPages({ range: '24h' });
  assert.equal(r.hours[0].humanVisitors, 2);
});

test('source history preserves gaps and compares only complete adjacent UTC hours', async () => {
  const { sourceTimelines } = await import('../src/lib/traffic-pages');
  const at = (hour: number) =>
    new Date(Date.UTC(2026, 11, 19, hour)).toISOString();
  const series = sourceTimelines({
    range: 'today',
    since: at(0),
    until: at(5),
    channelHours: [3, 6, 0, 5, 99].flatMap((humanTotal, index) =>
      humanTotal
        ? [{ bucket: at(index), sourceHost: 'search.example', humanTotal }]
        : []
    ),
  }).get('search.example')!;
  assert.deepEqual(
    series.map((row) => row.value),
    [3, 6, undefined, 5, 99]
  );
  assert.deepEqual(
    series.map((row) => row.previous),
    [undefined, 3, undefined, undefined, undefined]
  );
  assert.deepEqual(
    series.map((row) => row.ongoing),
    [false, false, false, false, true]
  );
});

test('source history excludes partial days and days missing a source observation from changes', async () => {
  const { sourceTimelines } = await import('../src/lib/traffic-pages');
  const at = (hour: number) =>
    new Date(Date.UTC(2026, 11, 12, hour)).toISOString();
  const series = sourceTimelines({
    range: '7d',
    since: at(12),
    until: at(180),
    channelHours: Array.from({ length: 168 }, (_, i) => ({
      bucket: at(i + 12),
      sourceHost: '',
      humanTotal: 1,
    })).filter(({ bucket }) => bucket !== at(73)),
  }).get('')!;
  assert.deepEqual(
    series.map((row) => row.value),
    [12, 24, 24, 23, 24, 24, 24, 12]
  );
  assert.deepEqual(
    series.map((row) => row.previous),
    [undefined, undefined, 24, undefined, undefined, 24, 24, undefined]
  );
  assert.equal(series.at(-1)?.ongoing, true);
});
