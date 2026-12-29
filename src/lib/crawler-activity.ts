import type { CrawlerEvent, CrawlerEventsResponse } from './crawler-types';
import {
  utcDayStart,
  type CrawlerStatus,
  type TrafficRange,
} from './traffic-types';

export type CrawlerActivityScope = {
  family?: string;
  group?: string;
  status?: CrawlerStatus;
};

export type CrawlerActivityPageRequest = CrawlerActivityScope & {
  page: number;
  pageSize: number;
  asOf?: string;
};

type ActivityState =
  | 'complete'
  | 'disabled'
  | 'limited'
  | 'changed'
  | 'page-error';
const PAGE_SIZE = 100;
const PAGE_LIMIT = 10;
const DAY = 86_400_000;
const rangeMs = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY };

/** A bounded, contiguous prefix of stored observations, not a capture log. */
export async function readCrawlerActivity(
  range: TrafficRange,
  scope: CrawlerActivityScope,
  readPage: (
    input: CrawlerActivityPageRequest
  ) => Promise<CrawlerEventsResponse>,
  signal?: AbortSignal
) {
  signal?.throwIfAborted();
  const first = await readPage({
    ...scope,
    page: 1,
    pageSize: PAGE_SIZE,
    asOf: undefined,
  });
  signal?.throwIfAborted();
  const { asOf, host, total, pageSize, startedAt } = first;
  const until = Date.parse(asOf);
  const requestedStart =
    range === 'today' ? utcDayStart(until) : until - rangeMs[range];
  const items: CrawlerEvent[] = [];
  const ids = new Set<string>();
  let since = first.since;
  let before = until;
  let hasReportedGap = false;
  const result = (state: ActivityState, error?: unknown) => ({
    state,
    error,
    items,
    total,
    asOf,
    since,
    startedAt,
    windowClipped: Date.parse(since) > requestedStart,
    hasReportedGap,
  });

  if (first.enabled === false) return result('disabled');

  for (let page = 1; page <= PAGE_LIMIT; page++) {
    let data = first;
    if (page > 1) {
      try {
        signal?.throwIfAborted();
        data = await readPage({ ...scope, page, pageSize, asOf });
        signal?.throwIfAborted();
      } catch (error) {
        signal?.throwIfAborted();
        return result('page-error', error);
      }
    }
    hasReportedGap ||= data.dropped > 0 || data.failed > 0;
    const start = Date.parse(data.since);
    const priorStart = Date.parse(since);
    if (
      data.enabled !== true ||
      !host ||
      data.host !== host ||
      data.page !== page ||
      data.pageSize !== pageSize ||
      !Number.isSafeInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > PAGE_SIZE ||
      !Number.isSafeInteger(total) ||
      total < 0 ||
      data.total !== total ||
      data.asOf !== asOf ||
      !Number.isFinite(until) ||
      !(
        start >= requestedStart &&
        (start < until ||
          (range === 'today' &&
            start === until &&
            start === requestedStart &&
            total === 0))
      ) ||
      // The rolling retention floor can advance even with a pinned upper bound.
      (range === '30d' ? start < priorStart : start !== priorStart) ||
      start > before ||
      data.items.length !== Math.min(pageSize, total - items.length)
    )
      return result('changed');

    const pageIds = new Set<string>();
    let cursor = before;
    const statusMin = scope.status ? Number(scope.status[0]) * 100 : undefined;
    for (const item of data.items) {
      const at = new Date(item.observedAt).getTime();
      if (
        !item.id ||
        ids.has(item.id) ||
        pageIds.has(item.id) ||
        !(at >= start && at < until && at <= cursor) ||
        item.host !== host ||
        (scope.family && item.family !== scope.family) ||
        (scope.group && item.safePath !== scope.group) ||
        (statusMin !== undefined &&
          !(item.statusCode >= statusMin && item.statusCode < statusMin + 100))
      )
        return result('changed');
      pageIds.add(item.id);
      cursor = at;
    }
    for (const id of pageIds) ids.add(id);
    items.push(...data.items);
    before = cursor;
    since = data.since;
    if (items.length === total) return result('complete');
  }
  return result('limited');
}

export const roundIntervals = [10, 30, 60] as const;
type RoundInterval = (typeof roundIntervals)[number];
const eventTime = (item: CrawlerEvent) => new Date(item.observedAt).getTime();
export const beijingHour = (item: CrawlerEvent) =>
  new Date(eventTime(item) + 8 * 3_600_000).getUTCHours();

type Round = {
  items: CrawlerEvent[];
  openOlder: boolean;
  openNewer: boolean;
};

/** Rows arrive in API order across validated pages; equal timestamps keep that order. */
export function summarizeCrawlerActivity(
  items: readonly CrawlerEvent[],
  window: { since: string; asOf: string; complete: boolean },
  minutes: RoundInterval
) {
  const threshold = minutes * 60_000;
  const byFamily = new Map<
    string,
    { family: string; hours: number[]; rounds: Round[] }
  >();
  for (const item of items) {
    let row = byFamily.get(item.family);
    if (!row) {
      row = {
        family: item.family,
        hours: Array<number>(24).fill(0),
        rounds: [],
      };
      byFamily.set(item.family, row);
    }
    row.hours[beijingHour(item)]++;
    const round = row.rounds.at(-1);
    if (
      !round ||
      eventTime(round.items.at(-1)!) - eventTime(item) > threshold
    ) {
      row.rounds.push({
        items: [item],
        openOlder: false,
        openNewer:
          !round && Date.parse(window.asOf) - eventTime(item) <= threshold,
      });
    } else {
      round.items.push(item);
    }
  }
  for (const row of byFamily.values()) {
    const oldest = row.rounds.at(-1)!;
    oldest.openOlder =
      !window.complete ||
      eventTime(oldest.items.at(-1)!) - Date.parse(window.since) < threshold;
  }
  return [...byFamily.values()].sort((a, b) =>
    a.family.localeCompare(b.family)
  );
}
