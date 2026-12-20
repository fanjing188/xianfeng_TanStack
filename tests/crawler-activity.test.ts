import assert from 'node:assert/strict';
import { test } from 'node:test';

import type {
  CrawlerEvent,
  CrawlerEventsResponse,
} from '../src/lib/crawler-types';

const asOf = '2026-12-19T18:00:00.000Z';
const since = '2026-12-18T18:00:00.000Z';
const event = (
  id: string,
  observedAt: string,
  fields: Partial<CrawlerEvent> = {}
): CrawlerEvent => ({
  id,
  observedAt,
  host: 'crawler.test',
  safePath: '/pricing',
  hasQuery: 0,
  kind: 'page',
  family: 'googlebot',
  proof: 'ua_only',
  method: 'GET',
  statusCode: 304,
  durationMs: null,
  isHtml: 0,
  ...fields,
});
const rows = [
  event('newer', '2026-12-19T17:15:00.000Z'),
  event('older', '2026-12-19T16:45:00.000Z'),
];
const page = (
  number: number,
  overrides: Partial<CrawlerEventsResponse> = {}
): CrawlerEventsResponse => ({
  enabled: true,
  dropped: 0,
  failed: 0,
  lastSuccess: asOf,
  startedAt: asOf,
  host: 'crawler.test',
  asOf,
  since,
  items: rows.slice(number - 1, number),
  total: 2,
  page: number,
  pageSize: 1,
  metrics: null,
  releases: [],
  ...overrides,
});

test('activity traverses pages on the first snapshot and preserves the scope', async () => {
  const { readCrawlerActivity } = await import('../src/lib/crawler-activity');
  const calls: { page: number; pageSize: number; asOf?: string }[] = [];
  const scope = {
    family: 'googlebot',
    group: '/pricing',
    status: '3xx',
  } as const;
  const result = await readCrawlerActivity('24h', scope, async (input) => {
    calls.push(input);
    return page(input.page);
  });
  assert.deepEqual(calls, [
    { ...scope, page: 1, pageSize: 100, asOf: undefined },
    { ...scope, page: 2, pageSize: 1, asOf },
  ]);
  assert.equal(result.state, 'complete');
  assert.deepEqual(result.items, rows);
});

test('disabled, capped, failed and inconsistent pages stay distinct from a complete empty result', async () => {
  const { readCrawlerActivity } = await import('../src/lib/crawler-activity');
  const disabled = await readCrawlerActivity('24h', {}, async ({ page: n }) => {
    assert.equal(n, 1);
    return page(n, { enabled: false, total: 0, items: [] });
  });
  assert.equal(disabled.state, 'disabled');
  const duplicate = await readCrawlerActivity('24h', {}, async ({ page: n }) =>
    page(n, { total: 100_000, items: [rows[n === 1 ? 0 : 1]] })
  );
  // Duplicate IDs cannot masquerade as later pages, even with a large total.
  assert.equal(duplicate.state, 'changed');
  assert.deepEqual(duplicate.items, rows);
  const limited = await readCrawlerActivity('24h', {}, async ({ page: n }) =>
    page(n, { total: 100_000, items: [{ ...rows[0], id: String(n) }] })
  );
  assert.equal(limited.state, 'limited');
  assert.equal(limited.items.length, 10);
  const failed = await readCrawlerActivity('24h', {}, async ({ page: n }) => {
    if (n === 2) throw new Error('offline');
    return page(n);
  });
  assert.equal(failed.state, 'page-error');
  assert.deepEqual(failed.items, rows.slice(0, 1));
  for (const bad of [
    { asOf: '2026-12-19T17:30:00.000Z' },
    { since: '2026-12-18T18:00:01.000Z' },
    { total: 3 },
    { host: 'another.test' },
    { items: [{ ...rows[1], statusCode: 404 }] },
    { items: [{ ...rows[1], observedAt: asOf }] },
  ]) {
    const result = await readCrawlerActivity(
      '24h',
      { status: '3xx' },
      async ({ page: n }) => page(n, n === 2 ? bad : undefined)
    );
    assert.equal(result.state, 'changed');
    assert.deepEqual(result.items, rows.slice(0, 1));
  }
  const empty = await readCrawlerActivity('24h', {}, async () =>
    page(1, { total: 0, items: [] })
  );
  assert.equal(empty.state, 'complete');
  assert.deepEqual(empty.items, []);
});

test('retention cutoff may advance within a fixed 30 day snapshot without proving collection coverage', async () => {
  const { readCrawlerActivity } = await import('../src/lib/crawler-activity');
  const firstSince = '2026-11-19T18:00:01.000Z';
  const laterSince = '2026-11-19T18:00:02.000Z';
  const result = await readCrawlerActivity('30d', {}, async ({ page: n }) =>
    page(n, {
      since: n === 1 ? firstSince : laterSince,
      dropped: n === 2 ? 1 : 0,
    })
  );
  assert.equal(result.state, 'complete');
  assert.equal(result.since, laterSince);
  assert.equal(result.windowClipped, true);
  assert.equal(result.hasReportedGap, true);
  assert.deepEqual(result.items, rows);
});

test('Beijing hour buckets count observations and rounds split only on same-family gaps over the threshold', async () => {
  const { summarizeCrawlerActivity } =
    await import('../src/lib/crawler-activity');
  const items = [
    event('a', '2026-12-19T16:40:00.000Z', {
      proof: 'google_verified',
      statusCode: 200,
    }),
    event('other', '2026-12-19T16:39:00.000Z', { family: 'bingbot' }),
    event('b', '2026-12-19T16:10:00.000Z', { proof: 'edge_bot' }),
    event('same-time', '2026-12-19T16:10:00.000Z'),
    event('c', '2026-12-19T15:50:00.000Z', { statusCode: 503 }),
    event('d', '2026-12-18T16:05:00.000Z'),
  ];
  const window = {
    since: '2026-12-18T16:00:00.000Z',
    asOf: '2026-12-19T17:00:00.000Z',
  };
  const report = (minutes: 10 | 30 | 60, complete = true) =>
    summarizeCrawlerActivity(items, { ...window, complete }, minutes);
  const grouped = report(30);
  assert.deepEqual(
    grouped.map(({ family }) => family),
    ['bingbot', 'googlebot']
  );
  const google = grouped[1];
  assert.equal(google.hours.length, 24);
  assert.equal(google.hours[0], 4);
  assert.equal(google.hours[23], 1);
  assert.equal(google.hours[1], 0);
  assert.deepEqual(
    google.rounds.map((round) => round.items.map(({ id }) => id)),
    [['a', 'b', 'same-time', 'c'], ['d']]
  );
  assert.deepEqual(google.rounds[0].items, [
    items[0],
    items[2],
    items[3],
    items[4],
  ]);
  assert.equal(google.rounds[0].openNewer, true);
  assert.equal(google.rounds[1].openOlder, true);
  assert.equal(report(10)[1].rounds.length, 4);
  assert.equal(report(60)[1].rounds.length, 2);
  assert.equal(report(30, false)[0].rounds[0].openOlder, true);
  assert.equal(report(30)[0].rounds[0].openOlder, false);
});
