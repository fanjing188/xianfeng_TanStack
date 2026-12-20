import assert from 'node:assert/strict';
import { test as nodeTest } from 'node:test';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';

import {
  crawlerReleases,
  type CrawlerRelease,
} from '../src/config/crawler-releases';
import * as revisits from '../src/lib/crawler-revisit';
import type { CrawlerEvent } from '../src/lib/crawler-types';
import { createCrawlerEventsReader } from '../src/modules/traffic/crawler-events';

const test = (globalThis as { test?: typeof nodeTest }).test ?? nodeTest;

test('release markers are empty until a deployment is verified', () => {
  assert.deepEqual(crawlerReleases, []);
});

test('revisit median uses millisecond gaps and retains distinct simultaneous events', () => {
  assert.deepEqual(revisits.revisit([9000, 1000, 3000], 2000), {
    count: 3,
    last: 9000,
    medianMs: 4000,
    waitMs: 1000,
  });
  assert.equal(revisits.revisit([1000, 1000], null).medianMs, 0);
  assert.equal(revisits.revisit([1000], 2000).medianMs, null);
  assert.equal(revisits.revisit([], 0).last, null);
});

test('release boundary separates versions without treating an index request as a release', () => {
  const at = (time: number) => new Date(time).toISOString();
  const marker = {
    host: 'site.test',
    path: '/pricing',
    kind: 'release' as const,
  };
  const marks = [
    { ...marker, at: at(20), revision: 'v2' },
    { ...marker, at: at(10), revision: 'v1' },
    {
      ...marker,
      at: at(12),
      kind: 'index_request' as const,
      revision: 'request',
    },
    { ...marker, at: at(13), host: 'other.test', revision: 'other host' },
    { ...marker, at: at(13), path: '/pricing/', revision: 'other path' },
    {
      ...marker,
      at: '1970-01-01',
      revision: 'date-only is not a release instant',
    },
  ];
  const evidence = [
    { at: 15, statusCode: 304 },
    { at: 20, statusCode: 200 },
  ];
  const result = revisits.releaseTimeline(
    marks,
    'site.test',
    '/pricing',
    evidence,
    {
      since: 9,
      asOf: 25,
      coveredFrom: 9,
      hasGap: false,
    }
  );
  assert.deepEqual(
    result?.map(({ revision, first, first200, waitMs }) => [
      revision,
      first,
      first200,
      waitMs,
    ]),
    [
      ['v1', 15, null, 5],
      ['request', 15, null, 3],
      ['v2', 20, 20, 0],
    ]
  );
});

const asOf = '2026-01-31T00:00:00.000Z';
const observedAt = '2026-01-30T12:00:00.000Z';
const health = {
  enabled: true,
  dropped: 0,
  failed: 0,
  host: 'site.test',
  lastSuccess: '2026-01-30T18:00:00.000Z',
  startedAt: '2026-01-01T00:00:00.000Z',
};

type EventInput = Partial<CrawlerEvent> & { id: string };
async function withEvents(
  run: (
    read: ReturnType<typeof createCrawlerEventsReader>,
    insert: (rows: EventInput[]) => Promise<void>
  ) => Promise<void>,
  markers: readonly CrawlerRelease[] = [],
  coverage: ReturnType<Parameters<typeof createCrawlerEventsReader>[1]> = health
) {
  const { trafficCrawlerEvent: event } =
    await import('../src/config/db/schema');
  const sqlite = createClient({ url: ':memory:' });
  try {
    await sqlite.execute(`create table traffic_crawler_event (
      id text primary key, observed_at text not null, host text not null,
      safe_path text not null, has_query integer not null, kind text not null,
      family text not null, proof text not null, method text not null,
      status_code integer not null, duration_ms integer, is_html integer not null
    )`);
    const database = drizzle(sqlite);
    const insert = async (rows: EventInput[]) => {
      await database.insert(event).values(
        rows.map((row) => ({
          host: health.host,
          safePath: '/pricing',
          family: 'googlebot',
          observedAt,
          hasQuery: 0,
          kind: 'page',
          proof: 'google_verified',
          method: 'GET',
          statusCode: 200,
          durationMs: null,
          isHtml: 1,
          ...row,
        }))
      );
    };
    await run(
      createCrawlerEventsReader(
        () => database,
        () => coverage,
        () => Date.parse(asOf),
        markers
      ),
      insert
    );
  } finally {
    sqlite.close();
  }
}

test('crawler events use the same exact site, path, family, status and snapshot for count and pages', async () => {
  await withEvents(async (read, insert) => {
    const error = { statusCode: 404 };
    await insert([
      { id: 'a', ...error },
      { id: 'b', ...error },
      { id: 'next-status', statusCode: 500 },
      { id: 'last-4xx', statusCode: 499 },
      { id: 'host', ...error, host: 'other.test' },
      { id: 'path', ...error, safePath: '/pricing/' },
      { id: 'family', ...error, family: 'bingbot' },
      { id: 'old', ...error, observedAt: '2026-01-29T23:59:59.999Z' },
    ]);
    const query = {
      range: '24h',
      group: '/pricing',
      family: 'googlebot',
      status: '4xx',
      asOf,
      pageSize: 2,
    };
    const first = await read(query);
    assert.deepEqual(
      first.items.map(({ id }) => id),
      ['last-4xx', 'b']
    );
    assert.equal(first.total, 3);
    assert.equal(first.asOf, asOf);
    assert.equal(first.since, '2026-01-30T00:00:00.000Z');
    assert.deepEqual(Object.keys(first.items[0]!).sort(), [
      'durationMs',
      'family',
      'hasQuery',
      'host',
      'id',
      'isHtml',
      'kind',
      'method',
      'observedAt',
      'proof',
      'safePath',
      'statusCode',
    ]);
    await insert([{ id: 'at-upper-bound', ...error, observedAt: asOf }]);
    const second = await read({ ...query, page: 2 });
    assert.deepEqual(
      second.items.map(({ id }) => id),
      ['a']
    );
    assert.equal(second.total, first.total);
  });
});

test('verified revisit metrics ignore timeline status and pagination but reject ineligible observations', async () => {
  await withEvents(async (read, insert) => {
    const time = (ms: number) =>
      new Date(Date.parse(observedAt) + ms).toISOString();
    await insert([
      { id: 'complete' },
      { id: 'same-millisecond' },
      { id: 'conditional', observedAt: time(1000), statusCode: 304, isHtml: 0 },
      { id: 'head', method: 'HEAD', observedAt: time(2000) },
      { id: 'non-html', isHtml: 0, observedAt: time(2000) },
      { id: 'query', hasQuery: 1, observedAt: time(2000) },
      { id: 'group', kind: 'group', observedAt: time(2000) },
      { id: 'discovery', kind: 'discovery', observedAt: time(2000) },
      { id: 'only-ua', proof: 'ua_only', observedAt: time(2000) },
      { id: 'edge', proof: 'edge_bot', observedAt: time(2000) },
      { id: 'other-family', family: 'bingbot', observedAt: time(2000) },
      { id: 'other-host', host: 'other.test', observedAt: time(2000) },
      { id: 'other-variant', safePath: '/zh/pricing', observedAt: time(2000) },
      { id: 'redirect', statusCode: 302, observedAt: time(2000) },
      { id: 'error', statusCode: 503, isHtml: 0, observedAt: time(2000) },
    ]);
    const query = {
      range: '24h',
      asOf,
      status: '5xx',
      family: 'googlebot',
      group: '/pricing',
      page: 2,
      pageSize: 1,
    };
    const response = await read(query);
    assert.deepEqual(response.items, []);
    assert.equal(response.total, 1);
    assert.deepEqual(response.metrics, {
      count: 3,
      last: Date.parse(time(1000)),
      medianMs: 500,
      truncated: false,
    });
    assert.equal((await read({ ...query, group: undefined })).metrics, null);
    assert.equal((await read({ ...query, family: 'bingbot' })).metrics, null);
    assert.equal((await read({ ...query, group: '/not-found' })).metrics, null);
  });
});

test('truncated revisit data retains exact observed count and latest timestamp but not a partial median', async () => {
  await withEvents(async (read, insert) => {
    for (let batch = 0; batch < 10; batch++) {
      await insert(
        Array.from({ length: 1000 }, (_, i) => ({ id: `${batch}-${i}` }))
      );
    }
    const last = Date.parse(observedAt) + 1000;
    await insert([{ id: 'later', observedAt: new Date(last).toISOString() }]);
    const response = await read({
      range: '24h',
      group: '/pricing',
      family: 'googlebot',
      asOf,
    });
    assert.deepEqual(response.metrics, {
      count: 10001,
      last,
      medianMs: null,
      truncated: true,
    });
  });
});

test('release observations never claim a complete wait from process-local health alone', async () => {
  const release = {
    host: health.host,
    path: '/pricing',
    at: '2026-01-30T01:00:00.000Z',
    kind: 'release',
    revision: 'v1',
  } as const;
  const conditional = Date.parse(observedAt);
  const full = conditional + 2000;
  await withEvents(
    async (read, insert) => {
      await insert([
        { id: 'version-304', statusCode: 304, isHtml: 0 },
        { id: 'version-200', observedAt: new Date(full).toISOString() },
      ]);
      const result = await read({
        range: '24h',
        group: '/pricing',
        family: 'googlebot',
        asOf,
      });
      assert.deepEqual(result.releases, [
        {
          at: release.at,
          path: release.path,
          kind: release.kind,
          revision: release.revision,
          first: conditional,
          first200: full,
          waitMs: null,
          state: 'incomplete',
        },
      ]);
    },
    [release]
  );
});

test('known collection gaps keep positive evidence without reporting a revisit median', async () => {
  for (const failure of [{ dropped: 1 }, { failed: 1 }]) {
    await withEvents(
      async (read, insert) => {
        const last = Date.parse(observedAt) + 1000;
        await insert([
          { id: 'first' },
          { id: 'later', observedAt: new Date(last).toISOString() },
        ]);
        const response = await read({
          range: '24h',
          group: '/pricing',
          family: 'googlebot',
          asOf,
        });
        assert.deepEqual(response.metrics, {
          count: 2,
          last,
          medianMs: null,
          truncated: false,
        });
      },
      [],
      { ...health, ...failure }
    );
  }
});

test('disabled collection returns no event data without opening a database', async () => {
  const read = createCrawlerEventsReader(
    () => assert.fail('disabled crawler reader must not open a database'),
    () => ({ ...health, enabled: false, lastSuccess: null }),
    () => Date.parse(asOf)
  );
  const response = await read({ range: '7d', group: '/pricing' });
  assert.equal(response.enabled, false);
  assert.equal(response.lastSuccess, null);
  assert.equal(response.metrics, null);
  assert.deepEqual(response.items, []);
  assert.equal(response.total, 0);
});

test('an old snapshot cannot widen the rolling retention window', async () => {
  await withEvents(async (read, insert) => {
    const lower = '2026-01-01T00:00:00.000Z';
    await insert([
      { id: 'expired', observedAt: '2025-12-31T23:59:59.999Z' },
      { id: 'at-floor', observedAt: lower },
    ]);
    const old = await read({ range: '30d', asOf: '2026-01-02T00:00:00.000Z' });
    assert.equal(old.since, lower);
    assert.deepEqual(
      old.items.map(({ id }) => id),
      ['at-floor']
    );
    const future = await read({
      range: '30d',
      asOf: '2026-02-01T00:00:00.000Z',
    });
    assert.equal(future.asOf, asOf);
  });
});
