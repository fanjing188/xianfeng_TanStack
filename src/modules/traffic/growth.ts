import { and, eq, gte, inArray, lt, ne, sql, sum } from 'drizzle-orm';

import { db } from '@/core/db';
import { envConfigs } from '@/config';
import {
  crawlerReleases,
  type CrawlerRelease,
} from '@/config/crawler-releases';
import {
  promotionReservation,
  trafficHourlyStat as stat,
  user,
} from '@/config/db/schema';
import { trafficSourceHost } from '@/lib/traffic-attribution';
import { sourceInfo } from '@/lib/traffic-channels';
import { normalizeTrafficPathGroup } from '@/lib/traffic-classifier';
import {
  growthBucket,
  growthWindow,
  type GrowthGranularity,
  type GrowthMarker,
  type GrowthRange,
  type GrowthSeriesPoint,
  type GrowthSourceRow,
  type TrafficGrowthResponse,
} from '@/lib/traffic-growth';

import { flushTrafficBuffer } from './service';

type GrowthInput = {
  range: GrowthRange;
  granularity?: GrowthGranularity;
  group?: string;
  bucket?: string;
};

export class InvalidGrowthBucket extends Error {}

const TOP_LIMIT = 5;
const SOURCE_LIMIT = 200;
const OTHER = '__other__';
const iso = (value: number) => new Date(value).toISOString();
const sumFor = (trafficClass: string) =>
  sql<number>`sum(case when ${stat.trafficClass} = ${trafficClass} then ${stat.requests} else 0 end)`.mapWith(
    Number
  );
const humanClass = inArray(stat.trafficClass, [
  'human_engaged',
  'human_passive',
]);
const humanRequests =
  sql<number>`sum(case when ${humanClass} then ${stat.requests} else 0 end)`.mapWith(
    Number
  );

type Counts = Map<string, number>;
const increment = (counts: Counts, key: string, count = 1) =>
  counts.set(key, (counts.get(key) ?? 0) + count);
const rank = (counts: Counts, limit: number) =>
  [...counts]
    .filter(([, count]) => count > 0)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, limit);
const breakdown = (keys: string[]) =>
  Object.fromEntries([...keys, OTHER].map((key) => [key, 0]));

function markersFor(
  markers: readonly CrawlerRelease[],
  since: number,
  until: number,
  granularity: GrowthGranularity,
  group: string | undefined
): GrowthMarker[] {
  return markers
    .map((marker) => ({ marker, time: Date.parse(marker.at) }))
    .filter(
      ({ marker, time }) =>
        time >= since &&
        time < until &&
        (group === undefined ||
          normalizeTrafficPathGroup(marker.path) === group)
    )
    .sort((a, b) => a.time - b.time)
    .map(({ marker, time }) => ({
      bucket: growthBucket(time, granularity),
      at: iso(time),
      kind: marker.kind,
      path: marker.path,
      label: marker.revision,
    }));
}

type Observation = {
  bucket: string;
  pathGroup: string;
  sourceHost: string;
  requests: number;
  humanEngaged: number;
  humanPassive: number;
  humanVisitors: number;
  botSearch: number;
  botAi: number;
};

type SourceTotals = {
  requests: number;
  humanTotal: number;
  humanEngaged: number;
  landings: Counts;
};

export async function getTrafficGrowth(
  { range, granularity: requested, group, bucket }: GrowthInput,
  markers: readonly CrawlerRelease[] = crawlerReleases
): Promise<TrafficGrowthResponse> {
  const { granularity, bucketMs, since, until, previousSince } = growthWindow(
    range,
    requested
  );
  const selected =
    bucket === undefined
      ? undefined
      : Date.parse(granularity === 'day' ? `${bucket}T00:00:00.000Z` : bucket);
  if (
    selected !== undefined &&
    (!Number.isFinite(selected) ||
      selected < since ||
      selected >= until ||
      growthBucket(selected, granularity) !== bucket)
  )
    throw new InvalidGrowthBucket(
      'Bucket must match the granularity and fall within the selected range'
    );

  await flushTrafficBuffer();

  // The selected bucket changes the attribution table and its comparison only.
  const today = range === 'today' && selected === undefined;
  const closedUntil = until - bucketMs;
  const day = 86_400_000;
  const comparisonStart = today
    ? since - day
    : selected === undefined
      ? previousSince
      : selected - bucketMs;
  const comparisonEnd = today ? closedUntil - day : (selected ?? since);
  const database = db();
  // Stored hours are ISO UTC strings. Group daily observations in the
  // database while summing the original hourly visitor estimates.
  const bucketColumn =
    granularity === 'day'
      ? sql<string>`substr(${stat.hourBucket}, 1, 10)`
      : stat.hourBucket;
  const within = (start: number, end: number) =>
    and(
      gte(stat.hourBucket, iso(start)),
      lt(stat.hourBucket, iso(end)),
      group === undefined ? undefined : eq(stat.pathGroup, group)
    );

  const [observations, previous, signups, trials]: [
    Observation[],
    { sourceHost: string; humanTotal: number; hour?: string }[],
    { at: Date; referrer: string; source: string }[],
    { at: string }[],
  ] = await Promise.all([
    database
      .select({
        bucket: bucketColumn,
        pathGroup: stat.pathGroup,
        sourceHost: stat.sourceHost,
        requests: sum(stat.requests).mapWith(Number),
        humanEngaged: sumFor('human_engaged'),
        humanPassive: sumFor('human_passive'),
        humanVisitors:
          sql<number>`sum(case when ${humanClass} then ${stat.uniqueVisitors} else 0 end)`.mapWith(
            Number
          ),
        botSearch: sumFor('bot_search'),
        botAi: sumFor('bot_ai'),
      })
      .from(stat)
      .where(within(since, until))
      .groupBy(bucketColumn, stat.pathGroup, stat.sourceHost),
    database
      .select({
        sourceHost: stat.sourceHost,
        humanTotal: humanRequests,
        ...(today ? { hour: stat.hourBucket } : {}),
      })
      .from(stat)
      .where(within(comparisonStart, comparisonEnd))
      .groupBy(stat.sourceHost, ...(today ? [stat.hourBucket] : [])),
    group !== undefined
      ? []
      : database
          .select({
            at: user.createdAt,
            referrer: user.referrer,
            source: user.utmSource,
          })
          .from(user)
          .where(
            and(
              eq(user.type, 'user'),
              gte(user.createdAt, new Date(since)),
              lt(user.createdAt, new Date(until))
            )
          ),
    group !== undefined
      ? []
      : database
          .select({ at: promotionReservation.created })
          .from(promotionReservation)
          .where(
            and(
              gte(promotionReservation.created, iso(since)),
              lt(promotionReservation.created, iso(until)),
              ne(promotionReservation.campaign, 'paid'),
              inArray(promotionReservation.state, ['held', 'success'])
            )
          ),
  ]);

  const signupBuckets: Counts = new Map();
  const signupSources: Counts = new Map();
  const trialBuckets: Counts = new Map();
  const ownHost = URL.parse(envConfigs.app_url)?.hostname;
  const ownHosts = ownHost ? [ownHost] : [];
  for (const { at, referrer, source } of signups) {
    const key = growthBucket(at, granularity);
    increment(signupBuckets, key);
    if (bucket === undefined || bucket === key)
      increment(signupSources, trafficSourceHost(referrer, source, ownHosts));
  }
  for (const { at } of trials)
    increment(trialBuckets, growthBucket(at, granularity));

  const closedCounts: Counts = new Map();
  const sourceCounts: Counts = new Map();
  const pageCounts: Counts = new Map();
  const table = new Map<string, SourceTotals>();
  for (const row of observations) {
    const human = row.humanEngaged + row.humanPassive;
    if (today && Date.parse(row.bucket) < closedUntil)
      increment(closedCounts, row.sourceHost, human);
    increment(sourceCounts, row.sourceHost, human);
    if (group === undefined) increment(pageCounts, row.pathGroup, human);
    if (bucket !== undefined && row.bucket !== bucket) continue;
    const source = table.get(row.sourceHost) ?? {
      requests: 0,
      humanTotal: 0,
      humanEngaged: 0,
      landings: new Map(),
    };
    source.requests += row.requests;
    source.humanTotal += human;
    source.humanEngaged += row.humanEngaged;
    increment(source.landings, row.pathGroup, human);
    table.set(row.sourceHost, source);
  }
  const topSources = rank(sourceCounts, TOP_LIMIT).map(([key]) => key);
  const topPages = rank(pageCounts, TOP_LIMIT).map(([key]) => key);
  const points = new Map<string, GrowthSeriesPoint>();
  for (const row of observations) {
    const key = row.bucket;
    const point = points.get(key) ?? {
      bucket: key,
      requests: 0,
      humanTotal: 0,
      humanEngaged: 0,
      humanPassive: 0,
      humanVisitors: 0,
      botSearch: 0,
      botAi: 0,
      botOther: 0,
      signups: group === undefined ? (signupBuckets.get(key) ?? 0) : null,
      guestTrials: group === undefined ? (trialBuckets.get(key) ?? 0) : null,
      byChannel: {
        search: 0,
        ai: 0,
        social: 0,
        referral: 0,
        email: 0,
        internal: 0,
        unknown: 0,
      },
      bySource: breakdown(topSources),
      ...(group === undefined ? { byPage: breakdown(topPages) } : {}),
    };
    const human = row.humanEngaged + row.humanPassive;
    point.requests += row.requests;
    point.humanTotal += human;
    point.humanEngaged += row.humanEngaged;
    point.humanPassive += row.humanPassive;
    point.humanVisitors += row.humanVisitors;
    point.botSearch += row.botSearch;
    point.botAi += row.botAi;
    point.botOther += row.requests - human - row.botSearch - row.botAi;
    point.byChannel[sourceInfo(row.sourceHost).channel] += human;
    point.bySource[
      topSources.includes(row.sourceHost) ? row.sourceHost : OTHER
    ]! += human;
    if (point.byPage)
      point.byPage[topPages.includes(row.pathGroup) ? row.pathGroup : OTHER]! +=
        human;
    points.set(key, point);
  }
  const previousCounts: Counts = new Map();
  const previousHours: Counts = new Map();
  for (const row of previous) {
    increment(previousCounts, row.sourceHost, row.humanTotal);
    if (row.hour)
      increment(previousHours, row.hour.slice(11, 13), row.humanTotal);
  }
  const elapsed = (closedUntil - since) / bucketMs;
  const currentHours = today
    ? [...points.keys()].filter((key) => Date.parse(key) < closedUntil).length
    : 0;
  const hasPreviousData = today
    ? elapsed > 0 && previousHours.size === elapsed && currentHours === elapsed
    : previousCounts.size > 0;
  // Retain sources that disappeared today so a complete drop remains visible.
  if (today && hasPreviousData)
    for (const [host, total] of previousCounts) {
      if (total > 0 && !table.has(host))
        table.set(host, {
          requests: 0,
          humanTotal: 0,
          humanEngaged: 0,
          landings: new Map(),
        });
    }
  const sources: GrowthSourceRow[] = [...table]
    .sort(
      ([a, x], [b, y]) =>
        y.humanTotal - x.humanTotal ||
        y.requests - x.requests ||
        a.localeCompare(b)
    )
    .slice(0, SOURCE_LIMIT)
    .map(([sourceHost, { requests, humanTotal, humanEngaged, landings }]) => {
      const before = hasPreviousData
        ? (previousCounts.get(sourceHost) ?? 0)
        : null;
      const comparable = today
        ? (closedCounts.get(sourceHost) ?? 0)
        : humanTotal;
      const delta = before === null ? null : comparable - before;
      return {
        sourceHost,
        channel: sourceInfo(sourceHost).channel,
        requests,
        humanTotal,
        humanEngaged,
        previousHumanTotal: before,
        deltaHuman: delta,
        deltaRate: before ? (comparable - before) / before : null,
        topLandings: rank(landings, 2).map(([pathGroup, total]) => ({
          pathGroup,
          humanTotal: total,
          share: total / humanTotal,
        })),
        signups:
          group === undefined ? (signupSources.get(sourceHost) ?? 0) : null,
      };
    });

  return {
    range,
    granularity,
    group: group ?? null,
    selectedBucket: bucket ?? null,
    since: iso(since),
    until: iso(until),
    previousSince: iso(today ? comparisonStart : previousSince),
    previousUntil: iso(today ? comparisonEnd : since),
    hasPreviousData,
    ...(today &&
      group !== undefined && {
        todayComparison: {
          hours: elapsed,
          currentHours,
          previousHours: previousHours.size,
          previousHumans: Object.fromEntries(previousHours),
        },
      }),
    sourcesTruncated: table.size > SOURCE_LIMIT,
    topSources,
    topPages,
    series: [...points.values()].sort((a, b) =>
      a.bucket.localeCompare(b.bucket)
    ),
    sources,
    markers: markersFor(markers, since, until, granularity, group),
  };
}
