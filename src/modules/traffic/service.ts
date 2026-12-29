import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
  sum,
} from 'drizzle-orm';

import { affectedRows, db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import { PaymentType } from '@/core/payment/types';
import { envConfigs } from '@/config';
import {
  order,
  promotionReservation,
  trafficHourlyStat,
  trafficVisitLog,
  user,
} from '@/config/db/schema';
import { trafficSourceHost } from '@/lib/traffic-attribution';
import {
  bucketDwellMs,
  classifyBeaconUpgrade,
  type TrafficClassification,
  type TrafficReason,
} from '@/lib/traffic-classifier';
import type { TrafficPagesResponse } from '@/lib/traffic-pages';
import type {
  CrawlerStatus,
  DeviceType,
  DwellBucket,
  TrafficBeaconPayload,
  TrafficBotsResponse,
  TrafficClass,
  TrafficFunnelResponse,
  TrafficOverviewResponse,
  TrafficRange,
  TrafficSample,
  TrafficSamplesResponse,
  TrafficTier,
} from '@/lib/traffic-types';

import { hourWindow, windowStart } from './hour-window';
import { boundedInteger } from './pagination';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const VISIT_RETENTION = 7 * DAY;
const BEACON_WINDOW = 15 * 60_000;
const FLUSH_INTERVAL = 20_000;
const FLUSH_SIZE = 200;
const MAX_BUCKETS = 400;
const MAX_VISITOR_KEYS = 80_000;
const MAX_SAMPLED_NETWORKS = 4_000;
const MAX_ACTIVE_SAMPLE_WRITES = 24;
const MAX_SAMPLES_PER_SECOND = 100;
const iso = (time: number) => new Date(time).toISOString();
const hour = (time: number) => iso(Math.floor(time / HOUR) * HOUR);

type Dimensions = {
  hourBucket: string;
  pathGroup: string;
  trafficClass: TrafficClass;
  botFamily: string;
  country: string;
  sourceHost: string;
  deviceType: DeviceType;
};

type Counters = {
  requests: number;
  uniqueVisitors: number;
  engagedVisitors: number;
  status2xx: number;
  status3xx: number;
  status4xx: number;
  status5xx: number;
};
const emptyCounters = (): Counters => ({
  requests: 0,
  uniqueVisitors: 0,
  engagedVisitors: 0,
  status2xx: 0,
  status3xx: 0,
  status4xx: 0,
  status5xx: 0,
});

type Bucket = Dimensions & Counters;
type Visit = Omit<
  TrafficSample,
  | 'id'
  | 'createdAt'
  | 'jsVerified'
  | 'humanEngaged'
  | 'dwellBucket'
  | 'reasons'
  | 'asn'
> & {
  reasons: TrafficReason[];
  asn: number;
  at?: number;
};
type VisitRow = typeof trafficVisitLog.$inferSelect;

const pending = new Map<string, Bucket>();
const seenHours = new Map<string, Map<string, number>>();
let seenKeys = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> | undefined;
let lastPruned = 0;
let activeWrites = 0;
let sampleSecond = 0;
let secondSamples = 0;
const sampleIntervals = new Map<string, { since: number; count: number }>();

function dimensions(
  visit: Omit<Dimensions, 'hourBucket'>,
  at: number
): Dimensions {
  return {
    hourBucket: hour(at),
    pathGroup: visit.pathGroup,
    trafficClass: visit.trafficClass,
    botFamily: visit.botFamily,
    country: visit.country,
    sourceHost: visit.sourceHost,
    deviceType: visit.deviceType,
  };
}

function dimensionKey(d: Dimensions) {
  return JSON.stringify([
    d.hourBucket,
    d.pathGroup,
    d.trafficClass,
    d.botFamily,
    d.country,
    d.sourceHost,
    d.deviceType,
  ]);
}

function uniqueDelta(
  d: Dimensions,
  key: string,
  networkHash: string,
  delta: 1 | -1
) {
  if (!networkHash) return 0;
  const now = Date.now();
  for (const [bucket, visitors] of seenHours) {
    if (Date.parse(bucket) + HOUR + BEACON_WINDOW >= now) continue;
    seenHours.delete(bucket);
    seenKeys -= visitors.size;
  }
  const visitor = JSON.stringify([key, networkHash]);
  const seen = seenHours.get(d.hourBucket) ?? new Map<string, number>();
  const before = seen.get(visitor) ?? 0;
  const after = before + delta;
  if (after > 0) {
    if (!before && seenKeys >= MAX_VISITOR_KEYS) return 0;
    if (!before) seenKeys++;
    seen.set(visitor, after);
    seenHours.set(d.hourBucket, seen);
    return before === 0 ? 1 : 0;
  }
  if (!before) return 0;
  seen.delete(visitor);
  seenKeys--;
  return -1;
}

function track(
  d: Dimensions,
  networkHash: string,
  status: number,
  delta: 1 | -1
) {
  const key = dimensionKey(d);
  const current = pending.get(key);
  if (!current && pending.size >= MAX_BUCKETS) return false;
  const bucket = current ?? { ...d, ...emptyCounters() };
  const unique = uniqueDelta(d, key, networkHash, delta);
  bucket.requests += delta;
  bucket.uniqueVisitors += unique;
  if (d.trafficClass === 'human_engaged') bucket.engagedVisitors += unique;
  if (status >= 200 && status < 300) bucket.status2xx += delta;
  if (status >= 300 && status < 400) bucket.status3xx += delta;
  if (status >= 400 && status < 500) bucket.status4xx += delta;
  if (status >= 500 && status < 600) bucket.status5xx += delta;
  pending.set(key, bucket);
  return true;
}

function scheduleFlush() {
  if (pending.size >= FLUSH_SIZE && !flushing) {
    void flushTrafficBuffer();
  } else if (pending.size && !timer) {
    timer = setTimeout(() => void flushTrafficBuffer(), FLUSH_INTERVAL);
    timer.unref?.();
  }
}

const counterNames = Object.keys(emptyCounters()) as (keyof Counters)[];

async function persistBuckets(batch: Bucket[]) {
  // Use bounded atomic batches for D1. Sort keys to acquire DB locks in a stable order.
  const rows = batch.sort((a, b) =>
    dimensionKey(a).localeCompare(dimensionKey(b))
  );
  for (let i = 0; i < rows.length; i += 40) {
    const now = iso(Date.now());
    await atomic((q) =>
      rows.slice(i, i + 40).map((bucket) => {
        const values = { ...bucket, id: crypto.randomUUID(), updatedAt: now };
        const set: Record<string, unknown> = { updatedAt: now };
        for (const name of counterNames) {
          const column = trafficHourlyStat[name];
          const delta = values[name];
          // A sampled correction can reach another instance before the original
          // microbatch. Signed deltas let the two writes commute.
          set[name] = sql`${column} + ${delta}`;
        }
        const insert = q.insert(trafficHourlyStat).values(values);
        return envConfigs.database_provider === 'mysql'
          ? insert.onDuplicateKeyUpdate({ set })
          : insert.onConflictDoUpdate({
              target: [
                trafficHourlyStat.hourBucket,
                trafficHourlyStat.pathGroup,
                trafficHourlyStat.trafficClass,
                trafficHourlyStat.botFamily,
                trafficHourlyStat.country,
                trafficHourlyStat.sourceHost,
                trafficHourlyStat.deviceType,
              ],
              set,
            });
      })
    ).catch(() => {
      // Analytics is best-effort. Drop a failed batch to keep memory bounded
      // and avoid duplicate totals if the connection dropped after commit.
    });
  }
}

export async function flushTrafficBuffer(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = undefined;
  while (flushing) await flushing;
  if (!pending.size) return;
  const batch = [...pending.values()];
  pending.clear();
  flushing = persistBuckets(batch);
  try {
    await flushing;
  } finally {
    flushing = undefined;
    scheduleFlush();
  }
}

function allowSample(hash: string, now: number, browser: boolean) {
  if (!hash || activeWrites >= MAX_ACTIVE_SAMPLE_WRITES) return false;
  const second = Math.floor(now / 1000);
  if (sampleSecond !== second) {
    sampleSecond = second;
    secondSamples = 0;
  }
  if (secondSamples >= MAX_SAMPLES_PER_SECOND) return false;
  let budget = sampleIntervals.get(hash);
  if (!budget || now - budget.since >= 60_000) {
    if (sampleIntervals.size >= MAX_SAMPLED_NETWORKS) {
      const oldest = sampleIntervals.keys().next().value;
      if (oldest) sampleIntervals.delete(oldest);
    }
    sampleIntervals.delete(hash);
    budget = { since: now, count: 0 };
    sampleIntervals.set(hash, budget);
  }
  if (budget.count >= (browser ? 20 : 4)) return false;
  budget.count++;
  secondSamples++;
  return true;
}

export async function recordServerVisit(input: Visit): Promise<void> {
  const { at = Date.now(), reasons, asn, ...visit } = input;
  const counted = track(
    dimensions(visit, at),
    visit.networkHash,
    visit.statusCode,
    1
  );
  scheduleFlush();
  if (
    !counted ||
    !allowSample(visit.networkHash, at, visit.trafficClass === 'suspected_bot')
  )
    return;
  activeWrites++;
  try {
    await db()
      .insert(trafficVisitLog)
      .values({
        ...visit,
        id: crypto.randomUUID(),
        asn: asn ? String(asn) : '',
        reasons: JSON.stringify(reasons),
        jsVerified: 0,
        humanEngaged: 0,
        dwellBucket: 'none',
        createdAt: iso(at),
      });
    if (at - lastPruned > HOUR) {
      lastPruned = at;
      await pruneTrafficVisits(at);
    }
  } catch {
    // Serving traffic and guest operations must work while analytics is unavailable.
  } finally {
    activeWrites--;
  }
}

function parseReasons(value: string): TrafficReason[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter(
          (reason): reason is TrafficReason => typeof reason === 'string'
        )
      : [];
  } catch {
    return [];
  }
}

function visitClassification(row: VisitRow): TrafficClassification {
  return {
    trafficClass: row.trafficClass as TrafficClass,
    botFamily: row.botFamily,
    score: row.score,
    reasons: parseReasons(row.reasons),
  };
}

function tier(value: TrafficClassification): {
  tier: TrafficTier;
  score: number;
} {
  const { trafficClass, score } = value;
  return {
    tier:
      trafficClass === 'bot_search' ||
      trafficClass === 'bot_ai' ||
      trafficClass === 'bot_preview'
        ? 'bot_automated'
        : trafficClass,
    score,
  };
}

const unknownTier = { tier: 'suspected_bot', score: 0 } as const;
const dwellBuckets: DwellBucket[] = [
  'none',
  'under_3s',
  '3_15s',
  '15_60s',
  'over_60s',
];

function hasTransferCapacity(old: Dimensions, next: Dimensions) {
  return (
    pending.size +
      Number(!pending.has(dimensionKey(old))) +
      Number(!pending.has(dimensionKey(next))) <=
    MAX_BUCKETS
  );
}

async function upgradeRow(
  row: VisitRow,
  next: TrafficClassification,
  dwell: DwellBucket,
  jsVerified: number
) {
  const at = Date.parse(row.createdAt);
  const current = {
    ...row,
    ...visitClassification(row),
    deviceType: row.deviceType as DeviceType,
  };
  const old = dimensions(current, at);
  const upgraded = dimensions(
    {
      ...current,
      ...next,
      deviceType:
        next.trafficClass === 'human_engaged' && current.deviceType === 'bot'
          ? 'unknown'
          : current.deviceType,
    },
    at
  );
  const changed = dimensionKey(old) !== dimensionKey(upgraded);
  if (changed && !hasTransferCapacity(old, upgraded))
    await flushTrafficBuffer();
  if (changed && !hasTransferCapacity(old, upgraded)) return null;
  const reasons = JSON.stringify(next.reasons);
  if (
    row.reasons === reasons &&
    row.dwellBucket === dwell &&
    row.jsVerified === jsVerified &&
    !changed
  )
    return tier(next);

  const result = await db()
    .update(trafficVisitLog)
    .set({
      ...next,
      reasons,
      jsVerified,
      dwellBucket: dwell,
      humanEngaged: next.trafficClass === 'human_engaged' ? 1 : 0,
      deviceType: upgraded.deviceType,
    })
    .where(
      and(
        eq(trafficVisitLog.id, row.id),
        eq(trafficVisitLog.trafficClass, row.trafficClass),
        eq(trafficVisitLog.reasons, row.reasons),
        eq(trafficVisitLog.dwellBucket, row.dwellBucket),
        eq(trafficVisitLog.jsVerified, row.jsVerified)
      )
    );
  if (affectedRows(result) !== 1) return null;
  if (changed) {
    if (!hasTransferCapacity(old, upgraded)) await flushTrafficBuffer();
    track(old, row.networkHash, row.statusCode, -1);
    track(upgraded, row.networkHash, row.statusCode, 1);
    scheduleFlush();
  }
  return tier(next);
}

export async function upgradeVisitFromBeacon(input: {
  networkHash: string;
  path: string;
  beacon: TrafficBeaconPayload;
}): Promise<{ tier: TrafficTier; score: number }> {
  if (!input.networkHash) return unknownTier;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const [row]: VisitRow[] = await db()
        .select()
        .from(trafficVisitLog)
        .where(
          and(
            eq(trafficVisitLog.networkHash, input.networkHash),
            eq(trafficVisitLog.path, input.path),
            gte(trafficVisitLog.createdAt, iso(Date.now() - BEACON_WINDOW))
          )
        )
        .orderBy(desc(trafficVisitLog.createdAt), desc(trafficVisitLog.id))
        .limit(1);
      if (!row) return unknownTier;
      const next = classifyBeaconUpgrade(
        visitClassification(row),
        input.beacon
      );
      const dwell =
        dwellBuckets[
          Math.max(
            dwellBuckets.indexOf(row.dwellBucket as DwellBucket),
            dwellBuckets.indexOf(bucketDwellMs(input.beacon.dwellMs))
          )
        ];
      const result = await upgradeRow(row, next, dwell, 1);
      if (result) return result;
    }
  } catch {
    // The caller can still continue when the sample or database is unavailable.
  }
  return unknownTier;
}

export async function markHumanVerified(
  networkHash: string,
  pathGroup?: string
): Promise<void> {
  if (!networkHash) return;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const [row]: VisitRow[] = await db()
        .select()
        .from(trafficVisitLog)
        .where(
          and(
            eq(trafficVisitLog.networkHash, networkHash),
            pathGroup ? eq(trafficVisitLog.pathGroup, pathGroup) : undefined,
            gte(trafficVisitLog.createdAt, iso(Date.now() - BEACON_WINDOW)),
            inArray(trafficVisitLog.trafficClass, [
              'suspected_bot',
              'human_passive',
              'human_engaged',
              'bot_automated',
            ]),
            ne(trafficVisitLog.botFamily, 'scanner')
          )
        )
        .orderBy(desc(trafficVisitLog.createdAt), desc(trafficVisitLog.id))
        .limit(1);
      if (!row) return;
      const result = await upgradeRow(
        row,
        {
          trafficClass: 'human_engaged',
          botFamily: '',
          score: 0,
          reasons: ['human_verified'],
        },
        row.dwellBucket as DwellBucket,
        row.jsVerified
      );
      if (result) return;
    }
  } catch {
    // Verification itself has already succeeded.
  }
}

function sampleWindowStart(since: string, now = Date.now()) {
  return iso(Math.max(Date.parse(since), now - VISIT_RETENTION));
}

function numbers(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function trafficCounts() {
  return {
    humanEngaged: 0,
    humanPassive: 0,
    botSearch: 0,
    botAi: 0,
    botPreview: 0,
    botAutomated: 0,
    suspectedBot: 0,
  };
}
const countKey: Record<TrafficClass, keyof ReturnType<typeof trafficCounts>> = {
  human_engaged: 'humanEngaged',
  human_passive: 'humanPassive',
  bot_search: 'botSearch',
  bot_ai: 'botAi',
  bot_preview: 'botPreview',
  bot_automated: 'botAutomated',
  suspected_bot: 'suspectedBot',
};
const botTotal = (row: ReturnType<typeof trafficCounts>) =>
  row.botSearch + row.botAi + row.botPreview + row.botAutomated;
const humanTotal = (row: ReturnType<typeof trafficCounts>) =>
  row.humanEngaged + row.humanPassive;
type CountRow = {
  trafficClass: string;
  requests: unknown;
  uniqueVisitors: unknown;
  engagedVisitors: unknown;
};

function countClasses(
  rows: CountRow[],
  metric: 'requests' | 'uniqueVisitors' = 'requests'
) {
  const counts = trafficCounts();
  for (const row of rows) {
    const key = countKey[row.trafficClass as TrafficClass];
    if (key) counts[key] += numbers(row[metric]);
  }
  return counts;
}

function grouped<T, K>(rows: readonly T[], keyOf: (row: T) => K) {
  const result = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const values = result.get(key);
    if (values) values.push(row);
    else result.set(key, [row]);
  }
  return result;
}

const sumRows = <T>(rows: readonly T[], value: (row: T) => unknown) =>
  rows.reduce((total, row) => total + numbers(value(row)), 0);

const stat = trafficHourlyStat;
const metrics = {
  trafficClass: stat.trafficClass,
  requests: sum(stat.requests),
  uniqueVisitors: sum(stat.uniqueVisitors),
  engagedVisitors: sum(stat.engagedVisitors),
};

export async function getTrafficOverview({
  range,
}: {
  range: TrafficRange;
}): Promise<TrafficOverviewResponse> {
  await flushTrafficBuffer();
  const { since, until } = hourWindow(range);
  const dateBucket =
    range === 'today' || range === '24h'
      ? stat.hourBucket
      : sql<string>`substr(${stat.hourBucket}, 1, 10)`;
  const scope = and(gte(stat.hourBucket, since), lt(stat.hourBucket, until));
  const database = db();
  const closedUntil = Date.parse(until) - HOUR;
  const start = Date.parse(since);
  // Only the timeline needs yesterday. Keep the other four reports scoped to today.
  const timelineScope =
    range === 'today' && closedUntil > start
      ? or(
          scope,
          and(
            gte(stat.hourBucket, iso(start - DAY)),
            lt(stat.hourBucket, iso(closedUntil - DAY))
          )
        )
      : scope;
  const [observations, pages, countries, sources, devices]: [
    (CountRow & { bucket: string })[],
    (CountRow & { pathGroup: string })[],
    (CountRow & { country: string })[],
    (CountRow & { sourceHost: string })[],
    (CountRow & { deviceType: DeviceType })[],
  ] = await Promise.all([
    database
      .select({ ...metrics, bucket: dateBucket })
      .from(stat)
      .where(timelineScope)
      .groupBy(dateBucket, stat.trafficClass),
    database
      .select({ ...metrics, pathGroup: stat.pathGroup })
      .from(stat)
      .where(scope)
      .groupBy(stat.pathGroup, stat.trafficClass),
    database
      .select({ ...metrics, country: stat.country })
      .from(stat)
      .where(scope)
      .groupBy(stat.country, stat.trafficClass),
    database
      .select({ ...metrics, sourceHost: stat.sourceHost })
      .from(stat)
      .where(scope)
      .groupBy(stat.sourceHost, stat.trafficClass),
    database
      .select({ ...metrics, deviceType: stat.deviceType })
      .from(stat)
      .where(scope)
      .groupBy(stat.deviceType, stat.trafficClass),
  ]);
  const timeline =
    range === 'today'
      ? observations.filter((row) => row.bucket >= since)
      : observations;
  const previous =
    range === 'today' ? observations.filter((row) => row.bucket < since) : [];
  const priorHours = grouped(previous, (row) => row.bucket);
  const totals = countClasses(timeline);
  const requests = sumRows(timeline, (row) => row.requests);
  const uniqueVisitors = sumRows(timeline, (row) => row.uniqueVisitors);
  const series = grouped(timeline, (row) => row.bucket);
  const buckets = new Set<string>();
  const end = Date.parse(until);
  for (let at = Date.parse(since); at < end; at += HOUR) {
    const time = iso(at);
    buckets.add(
      range === 'today' || range === '24h' ? time : time.slice(0, 10)
    );
  }
  return {
    range,
    since,
    ...(range === 'today' && {
      todayComparison: {
        hours: (closedUntil - start) / HOUR,
        currentHours: [...series.keys()].filter(
          (bucket) => Date.parse(bucket) < closedUntil
        ).length,
        previousHours: priorHours.size,
        previousHumans: Object.fromEntries(
          [...priorHours].map(([time, rows]) => [
            time.slice(11, 13),
            humanTotal(countClasses(rows)),
          ])
        ),
        previous: countClasses(previous),
      },
    }),
    totals: {
      ...totals,
      requests,
      uniqueVisitors,
      humanTotal: humanTotal(totals),
      botTotal: botTotal(totals),
      humanShare: requests ? humanTotal(totals) / requests : null,
      engagedShare: humanTotal(totals)
        ? totals.humanEngaged / humanTotal(totals)
        : 0,
    },
    series: [...buckets].map((bucket) => ({
      bucket,
      ...countClasses(series.get(bucket) ?? []),
    })),
    topPages: [...grouped(pages, (row) => row.pathGroup)]
      .map(([pathGroup, rows]) => {
        const counts = countClasses(rows);
        return {
          pathGroup,
          requests: sumRows(rows, (row) => row.requests),
          humanTotal: humanTotal(counts),
          humanEngaged: counts.humanEngaged,
          botSearch: counts.botSearch,
          botAi: counts.botAi,
          botAutomated: counts.botAutomated,
        };
      })
      .sort((a, b) => b.requests - a.requests)
      .slice(0, 20),
    topCountries: [...grouped(countries, (row) => row.country)]
      .map(([country, rows]) => {
        const counts = countClasses(rows);
        return {
          country,
          humanTotal: humanTotal(counts),
          botTotal: botTotal(counts),
          requests: sumRows(rows, (row) => row.requests),
        };
      })
      .sort((a, b) => b.requests - a.requests)
      .slice(0, 20),
    topSources: [...grouped(sources, (row) => row.sourceHost)]
      .map(([sourceHost, rows]) => {
        const counts = countClasses(rows);
        return {
          sourceHost,
          humanTotal: humanTotal(counts),
          humanEngaged: counts.humanEngaged,
          botTotal: botTotal(counts),
        };
      })
      .sort((a, b) => b.humanTotal - a.humanTotal || b.botTotal - a.botTotal)
      .slice(0, 20),
    devices: [...grouped(devices, (row) => row.deviceType)]
      .map(([deviceType, rows]) => {
        const counts = countClasses(rows);
        return {
          deviceType,
          humanTotal: humanTotal(counts),
          botTotal: botTotal(counts),
        };
      })
      .sort((a, b) => b.humanTotal + b.botTotal - a.humanTotal - a.botTotal),
  };
}

const pageReportSums = {
  requests: sum(stat.requests),
  humanTotal: sql`sum(case when ${stat.trafficClass} in ('human_engaged', 'human_passive') then ${stat.requests} else 0 end)`,
  humanEngaged: sql`sum(case when ${stat.trafficClass} = 'human_engaged' then ${stat.requests} else 0 end)`,
  botSearch: sql`sum(case when ${stat.trafficClass} = 'bot_search' then ${stat.requests} else 0 end)`,
  botAi: sql`sum(case when ${stat.trafficClass} = 'bot_ai' then ${stat.requests} else 0 end)`,
  other: sql`sum(case when ${stat.trafficClass} not in ('human_engaged', 'human_passive', 'bot_search', 'bot_ai') then ${stat.requests} else 0 end)`,
};

type PageReportCountRow = Record<keyof typeof pageReportSums, unknown>;
function pageReportCounts(row: PageReportCountRow) {
  return {
    requests: numbers(row.requests),
    humanTotal: numbers(row.humanTotal),
    humanEngaged: numbers(row.humanEngaged),
    botSearch: numbers(row.botSearch),
    botAi: numbers(row.botAi),
    other: numbers(row.other),
  };
}

const PAGE_SOURCE_LIMIT = 200;
const CHANNEL_SOURCE_BATCH = 50;
export async function getTrafficPages({
  range,
  group,
}: {
  range: TrafficRange;
  group?: string;
}): Promise<TrafficPagesResponse> {
  await flushTrafficBuffer();
  const { since, until } = hourWindow(range);
  const window = and(gte(stat.hourBucket, since), lt(stat.hourBucket, until));
  const scope = and(
    window,
    group === undefined ? undefined : eq(stat.pathGroup, group)
  );
  const observed = sql`${pageReportSums.requests} > 0`;
  const database = db();
  const [pageRows, hourRows, sourceRows]: [
    (PageReportCountRow & { pathGroup: string })[],
    (PageReportCountRow & { bucket: string; humanVisitors: unknown })[],
    (PageReportCountRow & { sourceHost: string })[],
  ] = await Promise.all([
    database
      .select({ pathGroup: stat.pathGroup, ...pageReportSums })
      .from(stat)
      .where(window)
      .groupBy(stat.pathGroup)
      .having(observed)
      .orderBy(desc(pageReportSums.requests), stat.pathGroup),
    database
      .select({
        bucket: stat.hourBucket,
        humanVisitors: sql`sum(case when ${stat.trafficClass} in ('human_engaged','human_passive') then ${stat.uniqueVisitors} else 0 end)`,
        ...pageReportSums,
      })
      .from(stat)
      .where(scope)
      .groupBy(stat.hourBucket)
      .having(observed)
      .orderBy(stat.hourBucket),
    database
      .select({ sourceHost: stat.sourceHost, ...pageReportSums })
      .from(stat)
      .where(scope)
      .groupBy(stat.sourceHost)
      .having(observed)
      .orderBy(desc(pageReportSums.requests), stat.sourceHost)
      .limit(PAGE_SOURCE_LIMIT + 1),
  ]);
  const sources = sourceRows.slice(0, PAGE_SOURCE_LIMIT).map((row) => ({
    sourceHost: row.sourceHost,
    ...pageReportCounts(row),
  }));

  const channelHours: TrafficPagesResponse['channelHours'] = [];
  // Restrict the hourly result to the returned hosts, keeping each statement
  // below D1's bind-parameter limit. The empty source is a real bucket.
  const sourceHosts = sources.map(({ sourceHost }) => sourceHost);
  for (let i = 0; i < sourceHosts.length; i += CHANNEL_SOURCE_BATCH) {
    const rows: { bucket: string; sourceHost: string; humanTotal: unknown }[] =
      await database
        .select({
          bucket: stat.hourBucket,
          sourceHost: stat.sourceHost,
          humanTotal: pageReportSums.requests,
        })
        .from(stat)
        .where(
          and(
            scope,
            inArray(
              stat.sourceHost,
              sourceHosts.slice(i, i + CHANNEL_SOURCE_BATCH)
            ),
            inArray(stat.trafficClass, ['human_engaged', 'human_passive'])
          )
        )
        .groupBy(stat.hourBucket, stat.sourceHost)
        .having(observed);
    for (const row of rows) {
      channelHours.push({ ...row, humanTotal: numbers(row.humanTotal) });
    }
  }
  channelHours.sort(
    (a, b) =>
      a.bucket.localeCompare(b.bucket) ||
      a.sourceHost.localeCompare(b.sourceHost)
  );

  return {
    range,
    since,
    until,
    pages: pageRows.map((row) => ({
      pathGroup: row.pathGroup,
      ...pageReportCounts(row),
    })),
    hours: hourRows.map((row) => ({
      bucket: row.bucket,
      pathGroup: group ?? '*',
      humanVisitors: numbers(row.humanVisitors),
      ...pageReportCounts(row),
    })),
    sources,
    sourcesTruncated: sourceRows.length > PAGE_SOURCE_LIMIT,
    channelHours,
  };
}

const log = trafficVisitLog;

export async function getTrafficBots({
  range,
}: {
  range: TrafficRange;
}): Promise<TrafficBotsResponse> {
  await flushTrafficBuffer();
  const { since, until } = hourWindow(range);
  const samplesSince = sampleWindowStart(since);
  const [bots, networks]: [
    {
      trafficClass: string;
      botFamily: string;
      pathGroup: string;
      requests: unknown;
      status2xx: unknown;
      status3xx: unknown;
      status4xx: unknown;
      status5xx: unknown;
      lastHour: string | null;
    }[],
    {
      networkHash: string;
      requests: unknown;
      avgScore: unknown;
      maxScore: unknown;
      lastSeen: string;
    }[],
  ] = await Promise.all([
    db()
      .select({
        trafficClass: stat.trafficClass,
        botFamily: stat.botFamily,
        pathGroup: stat.pathGroup,
        requests: sum(stat.requests),
        status2xx: sum(stat.status2xx),
        status3xx: sum(stat.status3xx),
        status4xx: sum(stat.status4xx),
        status5xx: sum(stat.status5xx),
        lastHour: sql<
          string | null
        >`max(case when ${stat.requests} > 0 then ${stat.hourBucket} end)`,
      })
      .from(stat)
      .where(
        and(
          gte(stat.hourBucket, since),
          lt(stat.hourBucket, until),
          inArray(stat.trafficClass, [
            'bot_search',
            'bot_ai',
            'bot_preview',
            'bot_automated',
          ])
        )
      )
      .groupBy(stat.trafficClass, stat.botFamily, stat.pathGroup),
    db()
      .select({
        networkHash: log.networkHash,
        requests: count(),
        avgScore: sql`avg(${log.score})`,
        maxScore: sql`max(${log.score})`,
        lastSeen: sql<string>`max(${log.createdAt})`,
      })
      .from(log)
      .where(
        and(
          gte(log.createdAt, samplesSince),
          lt(log.createdAt, until),
          inArray(log.trafficClass, ['suspected_bot', 'bot_automated'])
        )
      )
      .groupBy(log.networkHash)
      .orderBy(
        desc(sql`max(${log.score})`),
        desc(count()),
        desc(sql`max(${log.createdAt})`)
      )
      .limit(30),
  ]);
  const families = (category: TrafficClass) =>
    [
      ...grouped(
        bots.filter((row) => row.trafficClass === category),
        (row) => row.botFamily
      ),
    ]
      .map(([botFamily, rows]) => ({
        summary: {
          botFamily,
          requests: sumRows(rows, (row) => row.requests),
          status2xx: sumRows(rows, (row) => row.status2xx),
          status3xx: sumRows(rows, (row) => row.status3xx),
          lastHour: rows.reduce<string | null>(
            (latest, row) =>
              row.lastHour && (!latest || row.lastHour > latest)
                ? row.lastHour
                : latest,
            null
          ),
          llmsTxtHits: sumRows(rows, (row) =>
            row.pathGroup === '/llms.txt' ? row.requests : 0
          ),
          status4xx: sumRows(rows, (row) => row.status4xx),
          status5xx: sumRows(rows, (row) => row.status5xx),
        },
        paths: rows
          .map((row) => ({
            pathGroup: row.pathGroup,
            requests: numbers(row.requests),
          }))
          .sort((a, b) => b.requests - a.requests),
      }))
      .filter(({ summary }) => summary.requests > 0)
      .sort((a, b) => b.summary.requests - a.summary.requests);

  const suspiciousNetworks = await Promise.all(
    networks.map(async (network) => {
      const rows: Pick<
        VisitRow,
        'asn' | 'country' | 'trafficClass' | 'reasons'
      >[] = await db()
        .select({
          asn: log.asn,
          country: log.country,
          trafficClass: log.trafficClass,
          reasons: log.reasons,
        })
        .from(log)
        .where(
          and(
            eq(log.networkHash, network.networkHash),
            gte(log.createdAt, samplesSince),
            lt(log.createdAt, until),
            inArray(log.trafficClass, ['suspected_bot', 'bot_automated'])
          )
        )
        .orderBy(desc(log.createdAt))
        .limit(100);
      const reasons = new Map<string, number>();
      for (const row of rows)
        for (const reason of parseReasons(row.reasons))
          reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      return {
        ...network,
        requests: numbers(network.requests),
        avgScore: numbers(network.avgScore),
        maxScore: numbers(network.maxScore),
        asn: rows[0]?.asn ?? '',
        country: rows[0]?.country ?? '',
        trafficClass: (rows[0]?.trafficClass ??
          'suspected_bot') as TrafficClass,
        topReasons: [...reasons]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([reason]) => reason),
      };
    })
  );
  return {
    range,
    since,
    suspiciousNetworks,
    samplesSince,
    pageBots: bots.flatMap((row) => {
      const { trafficClass, botFamily, pathGroup, lastHour } = row;
      const requests = numbers(row.requests);
      if (
        (trafficClass !== 'bot_search' && trafficClass !== 'bot_ai') ||
        requests <= 0 ||
        !lastHour
      )
        return [];
      return [
        {
          trafficClass,
          botFamily,
          pathGroup,
          lastHour,
          requests,
          status2xx: numbers(row.status2xx),
          status3xx: numbers(row.status3xx),
          status4xx: numbers(row.status4xx),
          status5xx: numbers(row.status5xx),
        },
      ];
    }),
    searchBots: families('bot_search').map(({ summary, paths }) => ({
      ...summary,
      topPaths: paths.slice(0, 10).map((path) => path.pathGroup),
    })),
    aiBots: families('bot_ai').map(({ summary, paths }) => ({
      ...summary,
      topPaths: paths.slice(0, 10).map((path) => path.pathGroup),
      llmsHits: sumRows(
        paths.filter((path) =>
          ['/llms.txt', '/llms-full.txt'].includes(path.pathGroup)
        ),
        (path) => path.requests
      ),
    })),
    previewAndTools: families('bot_preview').map(({ summary }) => summary),
    automatedThreats: families('bot_automated').map(({ summary }) => summary),
  };
}

export async function getTrafficFunnel({
  range,
  source,
  country,
  pathGroup,
}: {
  range: TrafficRange;
  source?: string;
  country?: string;
  pathGroup?: string;
}): Promise<TrafficFunnelResponse> {
  await flushTrafficBuffer();
  const { since, until } = hourWindow(range);
  const date = new Date(since);
  const matchSource =
    source === '(direct)' || source === 'direct' ? '' : source;
  const matchCountry = country?.toUpperCase();
  const database = db();

  type Attribution = {
    source: string;
    referrer: string;
    country: string;
    events: unknown;
  };
  const account = {
    source: user.utmSource,
    referrer: user.referrer,
    country: user.country,
    events: count(),
  };
  const nonRenewal = or(
    isNull(order.paymentType),
    ne(order.paymentType, PaymentType.RENEW)
  );
  const humanAccount = inArray(user.type, ['user', 'guest']);
  const countryFilter =
    matchCountry === undefined ? undefined : eq(user.country, matchCountry);
  const ordersBy = (when: typeof order.createdAt | typeof order.paidAt) =>
    database
      .select(account)
      .from(order)
      .innerJoin(user, eq(order.userId, user.id))
      .where(
        and(
          gte(when, date),
          lt(when, new Date(until)),
          isNull(order.deletedAt),
          ne(order.status, 'deleted'),
          nonRenewal,
          humanAccount,
          countryFilter
        )
      )
      .groupBy(user.utmSource, user.referrer, user.country);

  const [visits, trials, signups, checkouts, paid]: [
    (CountRow & { sourceHost: string; pathGroup: string })[],
    { value: unknown }[],
    Attribution[],
    Attribution[],
    Attribution[],
  ] = await Promise.all([
    database
      .select({
        ...metrics,
        sourceHost: stat.sourceHost,
        pathGroup: stat.pathGroup,
      })
      .from(stat)
      .where(
        and(
          gte(stat.hourBucket, since),
          lt(stat.hourBucket, until),
          matchSource === undefined
            ? undefined
            : eq(stat.sourceHost, matchSource),
          matchCountry === undefined
            ? undefined
            : eq(stat.country, matchCountry),
          pathGroup ? eq(stat.pathGroup, pathGroup) : undefined
        )
      )
      .groupBy(stat.sourceHost, stat.pathGroup, stat.trafficClass),
    // promotionUsage is a shared counter table without timestamps. The
    // reservation ledger represents the same held/success usage exactly once.
    source !== undefined || country !== undefined || pathGroup
      ? []
      : database
          .select({ value: count() })
          .from(promotionReservation)
          .where(
            and(
              gte(promotionReservation.created, since),
              lt(promotionReservation.created, until),
              ne(promotionReservation.campaign, 'paid'),
              inArray(promotionReservation.state, ['held', 'success'])
            )
          ),
    pathGroup
      ? []
      : database
          .select(account)
          .from(user)
          .where(
            and(
              gte(user.createdAt, date),
              lt(user.createdAt, new Date(until)),
              eq(user.type, 'user'),
              countryFilter
            )
          )
          .groupBy(user.utmSource, user.referrer, user.country),
    pathGroup ? [] : ordersBy(order.createdAt),
    pathGroup ? [] : ordersBy(order.paidAt),
  ]);

  const sources = grouped(visits, (row) => row.sourceHost);
  const appHostname = new URL(envConfigs.app_url).hostname;
  function byAttribution(rows: Attribution[]) {
    const result = new Map<string, number>();
    for (const row of rows) {
      const key = trafficSourceHost(row.referrer, row.source, [appHostname]);
      if (matchSource !== undefined && matchSource !== key) continue;
      result.set(key, (result.get(key) ?? 0) + numbers(row.events));
    }
    return result;
  }
  const registrations = byAttribution(signups);
  const paymentConversions = byAttribution(paid);
  const keys = new Set([
    ...sources.keys(),
    ...registrations.keys(),
    ...paymentConversions.keys(),
  ]);
  const human = countClasses(visits, 'uniqueVisitors');
  return {
    range,
    since,
    steps: {
      totalRequests: sumRows(visits, (row) => row.requests),
      humanVisitors: humanTotal(human),
      humanEngaged: human.humanEngaged,
      guestTrials: numbers(trials[0]?.value),
      signups: sumRows([...registrations.values()], (value) => value),
      checkouts: sumRows(
        [...byAttribution(checkouts).values()],
        (value) => value
      ),
      paid: sumRows([...paymentConversions.values()], (value) => value),
    },
    bySource: [...keys]
      .map((key) => {
        const counts = countClasses(sources.get(key) ?? [], 'uniqueVisitors');
        return {
          source: key,
          humanVisitors: humanTotal(counts),
          humanEngaged: counts.humanEngaged,
          signups: registrations.get(key) ?? 0,
          paid: paymentConversions.get(key) ?? 0,
        };
      })
      .sort(
        (a, b) =>
          b.humanVisitors - a.humanVisitors ||
          b.signups - a.signups ||
          b.paid - a.paid
      )
      .slice(0, 20),
    byLanding: [...grouped(visits, (row) => row.pathGroup)]
      .map(([landing, rows]) => {
        const counts = countClasses(rows, 'uniqueVisitors');
        return {
          pathGroup: landing,
          humanVisitors: humanTotal(counts),
          humanEngaged: counts.humanEngaged,
        };
      })
      .sort((a, b) => b.humanVisitors - a.humanVisitors)
      .slice(0, 20),
  };
}

type SamplePagination = {
  range: TrafficRange;
  page?: number;
  pageSize?: number;
};
type TrafficSampleQuery = SamplePagination & {
  trafficClass?: TrafficClass;
  search?: string;
};
type CrawlerSampleQuery = SamplePagination & {
  scope: 'crawlers';
  family?: string;
  group?: string;
  status?: CrawlerStatus;
  asOf?: string;
};

export function getTrafficSamples(
  query: CrawlerSampleQuery
): Promise<TrafficSamplesResponse & { asOf: string }>;
export function getTrafficSamples(
  query: TrafficSampleQuery
): Promise<TrafficSamplesResponse>;
export async function getTrafficSamples({
  range,
  trafficClass,
  search,
  scope: sampleScope,
  family,
  group,
  status,
  asOf,
  page = 1,
  pageSize = 20,
}: TrafficSampleQuery & Partial<CrawlerSampleQuery>): Promise<
  TrafficSamplesResponse & { asOf?: string }
> {
  page = boundedInteger(page, 1, 10_000);
  pageSize = boundedInteger(pageSize, 20, 100);
  const term = search
    ?.trim()
    .toLowerCase()
    .slice(0, 100)
    .replace(/[!%_]/g, '!$&');
  const like = `%${term}%`;
  const statusStart = status ? Number(status[0]) * 100 : undefined;
  const now = Date.now();
  const requestedAsOf = asOf === undefined ? now : Date.parse(asOf);
  const snapshot =
    sampleScope === 'crawlers'
      ? Number.isFinite(requestedAsOf)
        ? Math.min(requestedAsOf, now)
        : now
      : undefined;
  const since = sampleWindowStart(windowStart(range, snapshot ?? now), now);
  const until = snapshot === undefined ? undefined : iso(snapshot);
  const scope = and(
    gte(log.createdAt, since),
    until ? lt(log.createdAt, until) : undefined,
    trafficClass ? eq(log.trafficClass, trafficClass) : undefined,
    sampleScope === 'crawlers'
      ? inArray(log.trafficClass, ['bot_search', 'bot_ai'])
      : undefined,
    family ? eq(log.botFamily, family) : undefined,
    group ? eq(log.pathGroup, group) : undefined,
    statusStart === undefined
      ? undefined
      : and(
          gte(log.statusCode, statusStart),
          lt(log.statusCode, statusStart + 100)
        ),
    term
      ? or(
          ...[
            log.path,
            log.pathGroup,
            log.botFamily,
            log.networkHash,
            log.sourceHost,
            log.utmSource,
            log.country,
            log.asn,
          ].map((column) => sql`lower(${column}) like ${like} escape '!'`)
        )
      : undefined
  );
  const database = db();
  const [rows, totals]: [VisitRow[], { total: unknown }[]] = await Promise.all([
    database
      .select()
      .from(log)
      .where(scope)
      .orderBy(desc(log.createdAt), desc(log.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    database.select({ total: count() }).from(log).where(scope),
  ]);
  return {
    items: rows.map((row) => ({
      ...row,
      jsVerified: row.jsVerified === 1,
      humanEngaged: row.humanEngaged === 1,
      reasons: parseReasons(row.reasons),
      trafficClass: row.trafficClass as TrafficClass,
      deviceType: row.deviceType as DeviceType,
      dwellBucket: row.dwellBucket as DwellBucket,
    })),
    total: numbers(totals[0]?.total),
    page,
    pageSize,
    ...(until ? { asOf: until } : {}),
  };
}

export async function pruneTrafficVisits(at = Date.now()) {
  await db()
    .delete(trafficVisitLog)
    .where(lt(trafficVisitLog.createdAt, iso(at - VISIT_RETENTION)));
}
