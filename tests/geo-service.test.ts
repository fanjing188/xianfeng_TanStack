import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';

import type { CrawlerRelease } from '../src/config/crawler-releases';
import {
  trafficCrawlerEvent as event,
  trafficHourlyStat as stat,
} from '../src/config/db/schema';
import { createGeoReader } from '../src/modules/traffic/geo';

const asOf = '2026-12-19T09:45:00.000Z';
const host = 'site.test';
const health = { enabled: true, host, dropped: 0, failed: 0 };

type Stat = typeof stat.$inferInsert;
type Event = typeof event.$inferInsert;

test('GEO compares equal UTC hour windows and builds a Beijing traffic profile from public GEO rows', async () => {
  await withDatabase(
    async ({ read, insertStats }) => {
      await insertStats([
        { id: 'first', hourBucket: '2026-12-19T01:00:00.000Z', requests: 3 },
        {
          id: 'dimension',
          hourBucket: '2026-12-19T01:00:00.000Z',
          requests: 4,
          country: 'US',
          status4xx: 2,
        },
        {
          id: 'proxy',
          hourBucket: '2026-12-19T02:00:00.000Z',
          trafficClass: 'bot_search',
          botFamily: 'googlebot',
        },
        { id: 'prior', hourBucket: '2026-12-18T23:00:00.000Z' },
        { id: 'too-early', hourBucket: '2026-12-18T21:00:00.000Z' },
        { id: 'upper-bound', hourBucket: '2026-12-19T04:00:00.000Z' },
        {
          id: 'not-a-geo-proxy',
          hourBucket: '2026-12-19T01:00:00.000Z',
          trafficClass: 'bot_search',
          botFamily: 'duckduckbot',
        },
        {
          id: 'fake',
          hourBucket: '2026-12-19T01:00:00.000Z',
          trafficClass: 'bot_automated',
        },
        {
          id: 'private',
          hourBucket: '2026-12-19T01:00:00.000Z',
          pathGroup: '/zh/account/private',
        },
        {
          id: 'unclassified',
          hourBucket: '2026-12-19T01:00:00.000Z',
          pathGroup: '/other',
        },
      ]);
      const window = {
        from: '2026-12-19T01:30:00Z',
        to: '2026-12-19T03:30:00Z',
      };
      assert.deepEqual(
        (await read(window)).rows.map(({ family }) => family),
        ['gptbot', 'googlebot']
      );
      const report = await read({ ...window, family: 'gptbot' });
      assert.equal(report.since, '2026-12-19T01:00:00.000Z');
      assert.equal(report.until, '2026-12-19T04:00:00.000Z');
      assert.equal(report.asOf, asOf);
      assert.deepEqual(
        report.rows.map(
          ({ path, family, purpose, requests, errors, lastHour }) => [
            path,
            family,
            purpose,
            requests,
            errors,
            lastHour,
          ]
        ),
        [['/pricing', 'gptbot', 'training', 7, 2, '2026-12-19T01:00:00.000Z']]
      );
      assert.deepEqual(
        report.previous.map(({ requests }) => requests),
        [1]
      );
      assert.equal(report.hours.length, 24);
      assert.deepEqual(
        report.hours.filter(({ requests }) => requests),
        [{ hour: 9, requests: 7 }]
      );
      assert.deepEqual(report.feeds, []);
    },
    { ...health, enabled: false }
  );
});

test('both GEO matrix windows use the same crawler, path and status filters as the heatmap', async () => {
  await withDatabase(
    async ({ read, insertStats }) => {
      for (const [period, hourBucket, status4xx] of [
        ['current', '2026-12-19T01:00:00.000Z', 3],
        ['previous', '2026-12-18T01:00:00.000Z', 2],
      ] as const) {
        const base = { hourBucket, requests: 12, status4xx, status5xx: 1 };
        await insertStats([
          { ...base, id: `${period}-match` },
          { ...base, id: `${period}-path`, pathGroup: '/blog' },
          { ...base, id: `${period}-purpose`, botFamily: 'oai-searchbot' },
          { ...base, id: `${period}-platform`, botFamily: 'claudebot' },
          {
            ...base,
            id: `${period}-no-matching-status`,
            hourBucket: hourBucket.replace('T01:', 'T02:'),
            status4xx: 0,
          },
        ]);
      }
      const filters = {
        range: '24h',
        platform: 'OpenAI',
        purpose: 'training',
        group: '/pricing',
        status: '4xx',
      };
      const report = await read(filters);
      const summarize = (rows: typeof report.rows) =>
        rows.map(({ path, family, requests, errors, lastHour }) => [
          path,
          family,
          requests,
          errors,
          lastHour,
        ]);
      assert.deepEqual(summarize(report.rows), [
        ['/pricing', 'gptbot', 3, 3, '2026-12-19T01:00:00.000Z'],
      ]);
      assert.deepEqual(summarize(report.previous), [
        ['/pricing', 'gptbot', 2, 2, '2026-12-18T01:00:00.000Z'],
      ]);
      assert.deepEqual(
        report.hours.filter(({ requests }) => requests),
        [{ hour: 9, requests: 3 }]
      );
      const successes = await read({ ...filters, status: '2xx' });
      assert.deepEqual(summarize(successes.rows), [
        ['/pricing', 'gptbot', 2, 0, '2026-12-19T02:00:00.000Z'],
      ]);
      const conflict = await read({ ...filters, family: 'oai-searchbot' });
      assert.deepEqual(conflict.rows, []);
      assert.deepEqual(conflict.previous, []);
    },
    { ...health, enabled: false }
  );
});

test('range presets are hour-aligned, never include future buckets and preserve the partial current hour', async () => {
  await withDatabase(
    async ({ read, insertStats }) => {
      await insertStats([
        { id: 'current-hour', hourBucket: '2026-12-19T09:00:00.000Z' },
        { id: 'future-hour', hourBucket: '2026-12-19T10:00:00.000Z' },
      ]);
      for (const [range, since] of [
        ['24h', '2026-12-18T10:00:00.000Z'],
        ['7d', '2026-12-12T10:00:00.000Z'],
        ['30d', '2026-11-19T10:00:00.000Z'],
        ['90d', '2026-09-20T10:00:00.000Z'],
      ]) {
        const report = await read({ range });
        assert.equal(report.since, since);
        assert.equal(report.until, '2026-12-19T10:00:00.000Z');
        assert.equal(report.asOf, asOf);
        assert.equal(report.rows[0]?.requests, 1);
      }
      const future = await read({
        from: '2026-12-20T01:00:00.000Z',
        to: '2026-12-21T01:00:00.000Z',
      });
      assert.equal(future.since, future.until);
      assert.deepEqual(future.rows, []);
      assert.deepEqual(future.previous, []);
    },
    { ...health, enabled: false }
  );
});

test('AI referrals combine matching source hosts for human visitors only and remain separate from bot platforms', async () => {
  await withDatabase(
    async ({ read, insertStats }) => {
      await insertStats([
        {
          id: 'passive',
          trafficClass: 'human_passive',
          deviceType: 'desktop',
          botFamily: '',
          sourceHost: 'chatgpt.com',
          uniqueVisitors: 8,
        },
        {
          id: 'engaged',
          trafficClass: 'human_engaged',
          deviceType: 'mobile',
          botFamily: '',
          sourceHost: 'chat.openai.com',
          uniqueVisitors: 3,
          engagedVisitors: 2,
        },
        {
          id: 'bot',
          sourceHost: 'chatgpt.com',
          uniqueVisitors: 99,
          engagedVisitors: 99,
        },
        {
          id: 'bot-in-human-class',
          trafficClass: 'human_passive',
          sourceHost: 'chatgpt.com',
          uniqueVisitors: 99,
        },
        {
          id: 'not-allowlisted',
          trafficClass: 'human_passive',
          deviceType: 'desktop',
          botFamily: '',
          sourceHost: 'chatgpt.com.example.test',
          uniqueVisitors: 99,
        },
        {
          id: 'private',
          trafficClass: 'human_passive',
          deviceType: 'desktop',
          botFamily: '',
          pathGroup: '/account',
          sourceHost: 'chatgpt.com',
          uniqueVisitors: 99,
        },
      ]);
      const report = await read({ range: '24h', platform: 'Google' });
      assert.deepEqual(report.referrals, [
        { platform: 'ChatGPT', path: '/pricing', visitors: 11, engaged: 2 },
      ]);
    },
    { ...health, enabled: false }
  );
});

test('exact pages stay inside the active host, public paths, filters, retention and pinned snapshot', async () => {
  await withDatabase(async ({ read, insertEvents }) => {
    await insertEvents([
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
      { id: 'wrong-host', host: 'other.test' },
      { id: 'wrong-path', safePath: '/zh/pricing' },
      { id: 'wrong-purpose', family: 'oai-searchbot' },
      { id: 'wrong-platform', family: 'claudebot' },
      { id: 'wrong-status', statusCode: 500 },
      { id: 'before-retention', observedAt: '2026-11-19T09:44:59.999Z' },
      { id: 'at-retention', observedAt: '2026-11-19T09:45:00.000Z' },
      { id: 'private', safePath: '/zh/settings/private' },
    ]);
    const query = {
      range: '90d',
      group: '/pricing',
      platform: 'OpenAI',
      purpose: 'training',
      status: '4xx',
      pageSize: 2,
      asOf,
    };
    const first = await read(query);
    assert.equal(first.detailSince, '2026-11-19T09:45:00.000Z');
    assert.deepEqual(
      first.items.map(({ id }) => id),
      ['c', 'b']
    );
    assert.equal(first.total, 4);
    await insertEvents([
      { id: 'at-cutoff', observedAt: asOf },
      { id: 'future', observedAt: '2026-12-19T09:50:00.000Z' },
    ]);
    const second = await read({ ...query, page: 2 });
    assert.equal(second.total, first.total);
    assert.deepEqual(
      second.items.map(({ id }) => id),
      ['a', 'at-retention']
    );
    assert.equal(
      (await read({ ...query, group: '/zh/settings/private' })).total,
      0
    );
    assert.equal((await read({ ...query, group: '/zh/pricing' })).total, 1);
    assert.equal(
      (await read({ ...query, asOf: '2027-01-01T00:00:00Z' })).total,
      4
    );
  });
});

test('revisits use only family-specific proof and eligible exact responses independently of pagination', async () => {
  const marker = {
    host,
    path: '/pricing',
    kind: 'release',
    at: '2026-12-19T08:00:00Z',
    revision: 'v1',
  } as const;
  await withDatabase(
    async ({ read, insertEvents }) => {
      const sample = { proof: 'provider_verified', statusCode: 200 };
      const at = (hour: string) => `2026-12-19T${hour}:00:00.000Z`;
      await insertEvents([
        { ...sample, id: 'pre-release', observedAt: at('07') },
        {
          ...sample,
          id: 'released',
          observedAt: at('08'),
          statusCode: 304,
          isHtml: 0,
        },
        { ...sample, id: 'last', observedAt: '2026-12-19T09:30:00.000Z' },
        { ...sample, id: 'ua', proof: 'ua_only' },
        { ...sample, id: 'edge', proof: 'edge_bot' },
        { ...sample, id: 'legacy-wrong-family', proof: 'google_verified' },
        {
          ...sample,
          id: 'legacy-right-family',
          proof: 'google_verified',
          family: 'googlebot',
        },
        { ...sample, id: 'query', hasQuery: 1 },
        { ...sample, id: 'head', method: 'HEAD' },
        { ...sample, id: 'group', kind: 'group' },
        { ...sample, id: 'not-html', isHtml: 0 },
        { ...sample, id: 'redirect', statusCode: 302 },
        { ...sample, id: 'other-exact-path', safePath: '/zh/pricing' },
      ]);
      const query = {
        range: '24h',
        group: '/pricing',
        family: 'gptbot',
        pageSize: 1,
        page: 99,
      };
      const report = await read(query);
      assert.deepEqual(report.items, []);
      assert.deepEqual(report.revisits, [
        {
          path: '/pricing',
          family: 'gptbot',
          count: 3,
          medianMs: 4_500_000,
          last: '2026-12-19T09:30:00.000Z',
          releaseAt: at('08'),
          firstAfter: at('08'),
        },
      ]);
      const filtered = await read({ ...query, status: '2xx' });
      assert.equal(filtered.revisits[0]?.count, 2);
      assert.equal(
        filtered.revisits[0]?.firstAfter,
        '2026-12-19T09:30:00.000Z'
      );
      assert.deepEqual((await read({ ...query, status: '5xx' })).revisits, []);
      assert.equal(
        (await read({ ...query, family: 'googlebot' })).revisits[0]?.count,
        1
      );
      const afterRelease = await read({
        ...query,
        from: at('09'),
        to: at('10'),
      });
      assert.equal(afterRelease.revisits[0]?.releaseAt, at('08'));
      assert.equal(afterRelease.revisits[0]?.firstAfter, null);
      assert.ok(report.alerts.some(({ code }) => code === 'coverage'));
    },
    health,
    [
      marker,
      { ...marker, at: '2026-12-19T09:00:00Z', kind: 'index_request' },
      { ...marker, at: '2026-12-19T09:10:00Z', host: 'other.test' },
    ]
  );
});

test('alerts distinguish material declines, new observations and consecutive denied or server failures', async () => {
  await withDatabase(async ({ read, insertStats, insertEvents }) => {
    await insertStats([
      {
        id: 'prior-volume',
        hourBucket: '2026-12-18T01:00:00.000Z',
        requests: 20,
      },
      {
        id: 'prior-tiny',
        hourBucket: '2026-12-18T01:00:00.000Z',
        pathGroup: '/',
        requests: 2,
      },
      { id: 'current-volume', requests: 7, status4xx: 3 },
      {
        id: 'new-platform',
        pathGroup: '/blog',
        botFamily: 'claudebot',
      },
      { id: 'new-page-existing-platform', pathGroup: '/blog' },
    ]);
    const sample = { proof: 'provider_verified' };
    await insertEvents([
      ...[401, 403, 429].map((statusCode, i) => ({
        ...sample,
        id: `denied-${i}`,
        statusCode,
      })),
      ...[500, 502, 503].map((statusCode, i) => ({
        ...sample,
        id: `server-${i}`,
        statusCode,
        family: 'claudebot',
      })),
      ...[403, 200, 403, 403].map((statusCode, i) => ({
        ...sample,
        id: `interrupted-${i}`,
        statusCode,
        family: 'oai-searchbot',
      })),
      ...[403, 403, 403].map((statusCode, i) => ({
        id: `unverified-${i}`,
        statusCode,
        family: 'chatgpt-user',
      })),
    ]);
    const { alerts } = await read({ range: '24h', status: '4xx' });
    const paths = (code: string) =>
      alerts
        .filter((alert) => alert.code === code)
        .map(({ path, family }) => [path, family]);
    assert.deepEqual(paths('decline'), [['/pricing', 'gptbot']]);
    assert.deepEqual(paths('errors'), [
      ['/pricing', 'gptbot'],
      ['/pricing', 'claudebot'],
    ]);
    assert.deepEqual(paths('denied'), [['/pricing', 'gptbot']]);
    assert.deepEqual(
      paths('new_page').map(([path]) => path),
      ['/blog']
    );
    assert.deepEqual(
      paths('new_platform').map(([, family]) => family),
      ['claudebot']
    );
  });
});

test('enabled collection does not mistake hourly requests without verified exact evidence for coverage', async () => {
  await withDatabase(async ({ read, insertStats, insertEvents }) => {
    await insertStats([{ id: 'aggregate' }]);
    await insertEvents([{ id: 'unverified', statusCode: 200 }]);
    const report = await read({ range: '24h' });
    assert.equal(report.total, 1);
    assert.deepEqual(report.revisits, []);
    assert.ok(
      report.alerts.some(
        ({ code, path, family }) => code === 'coverage' && !path && !family
      )
    );
  });
});

test('revisit evidence preserves count and last without a median over a truncated or known-gapped sequence', async () => {
  const sample = { proof: 'provider_verified', statusCode: 200 };
  await withDatabase(async ({ read, insertEvents }) => {
    for (let batch = 0; batch < 10; batch++) {
      await insertEvents(
        Array.from({ length: 1000 }, (_, i) => ({
          ...sample,
          id: `${batch}-${i}`,
        }))
      );
    }
    await insertEvents([
      { ...sample, id: 'newest', observedAt: '2026-12-19T09:41:00.000Z' },
    ]);
    const report = await read({ range: '24h', group: '/pricing' });
    assert.equal(report.total, 10_001);
    assert.deepEqual(
      report.revisits.map(({ count, last, medianMs }) => [
        count,
        last,
        medianMs,
      ]),
      [[10_001, '2026-12-19T09:41:00.000Z', null]]
    );
  });
  await withDatabase(
    async ({ read, insertEvents }) => {
      await insertEvents([
        { ...sample, id: 'first' },
        { ...sample, id: 'second' },
      ]);
      const report = await read({ range: '24h', group: '/pricing' });
      assert.equal(report.revisits[0]?.count, 2);
      assert.equal(report.revisits[0]?.medianMs, null);
      assert.ok(report.alerts.some(({ code }) => code === 'coverage'));
    },
    { ...health, dropped: 1 }
  );
});

test('disabled collection returns summaries without touching the missing event table', async () => {
  await withDatabase(
    async ({ read, insertStats }) => {
      await insertStats([{ id: 'aggregate' }]);
      const result = await read({ range: '24h' });
      assert.equal(result.enabled, false);
      assert.equal(result.rows.length, 1);
      assert.deepEqual(result.items, []);
      assert.equal(result.total, 0);
    },
    { ...health, enabled: false }
  );
});

async function withDatabase(
  run: (fixture: {
    read: ReturnType<typeof createGeoReader>;
    insertStats: (rows: (Partial<Stat> & { id: string })[]) => Promise<void>;
    insertEvents: (rows: (Partial<Event> & { id: string })[]) => Promise<void>;
  }) => Promise<void>,
  coverage = health,
  markers: readonly CrawlerRelease[] = []
) {
  const sqlite = createClient({ url: ':memory:' });
  try {
    await sqlite.execute(`create table traffic_hourly_stat (
      id text primary key, hour_bucket text not null, path_group text not null,
      traffic_class text not null, bot_family text not null, country text not null,
      source_host text not null, device_type text not null, requests integer not null,
      unique_visitors integer not null, engaged_visitors integer not null,
      status_2xx integer not null, status_3xx integer not null, status_4xx integer not null,
      status_5xx integer not null, updated_at text not null
    )`);
    if (coverage.enabled)
      await sqlite.execute(`create table traffic_crawler_event (
      id text primary key, observed_at text not null, host text not null,
      safe_path text not null, has_query integer not null, kind text not null,
      family text not null, proof text not null, method text not null,
      status_code integer not null, duration_ms integer, is_html integer not null
    )`);
    const db = drizzle(sqlite);
    const insertStats = async (rows: (Partial<Stat> & { id: string })[]) => {
      await db.insert(stat).values(
        rows.map((row) => ({
          hourBucket: '2026-12-19T01:00:00.000Z',
          pathGroup: '/pricing',
          trafficClass: 'bot_ai',
          botFamily: 'gptbot',
          country: '',
          sourceHost: '',
          deviceType: 'bot',
          requests: 1,
          uniqueVisitors: 0,
          engagedVisitors: 0,
          status2xx: 1,
          status3xx: 0,
          status4xx: 0,
          status5xx: 0,
          updatedAt: asOf,
          ...row,
        }))
      );
    };
    const insertEvents = async (rows: (Partial<Event> & { id: string })[]) => {
      await db.insert(event).values(
        rows.map((row) => ({
          observedAt: '2026-12-19T09:40:00.000Z',
          host,
          safePath: '/pricing',
          family: 'gptbot',
          proof: 'ua_only',
          kind: 'page',
          hasQuery: 0,
          method: 'GET',
          statusCode: 403,
          durationMs: null,
          isHtml: 1,
          ...row,
        }))
      );
    };
    await run({
      read: createGeoReader(
        () => db,
        () => coverage,
        () => Date.parse(asOf),
        markers
      ),
      insertStats,
      insertEvents,
    });
  } finally {
    sqlite.close();
  }
}
