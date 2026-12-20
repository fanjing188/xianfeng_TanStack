import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  lt,
  max,
  ne,
  or,
  sql,
  sum,
} from 'drizzle-orm';

import { db } from '@/core/db';
import {
  crawlerReleases,
  type CrawlerRelease,
} from '@/config/crawler-releases';
import {
  trafficCrawlerEvent as event,
  trafficHourlyStat as stat,
} from '@/config/db/schema';
import { discoveryPaths, pageInventory } from '@/lib/crawler-report';
import { revisit } from '@/lib/crawler-revisit';
import type { CrawlerEvent } from '@/lib/crawler-types';
import {
  geoBot,
  geoFamilies,
  geoReferral,
  type GeoQuery,
  type GeoReport,
  type GeoRow,
} from '@/lib/geo';

import { crawlerHealth } from './crawler-storage';
import { boundedInteger } from './pagination';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RETENTION = 30 * DAY;
const MAX_REVISIT_EVENTS = 10_000;
const WINDOWS = {
  '24h': DAY,
  '7d': 7 * DAY,
  '30d': RETENTION,
  '90d': 90 * DAY,
};
const searchProxies = ['googlebot', 'bingbot'];
const aiFamilies = geoFamilies.filter(
  (family) => !searchProxies.includes(family)
);
const publicPaths = [
  ...new Set([...pageInventory().map(({ path }) => path), ...discoveryPaths]),
];
const unlocalized = sql<string>`case
  when substr(${event.safePath}, 1, 4) in ('/en/', '/zh/') then substr(${event.safePath}, 4)
  when ${event.safePath} in ('/en', '/zh') then '/'
  else ${event.safePath} end`;
const canonicalEventPath = sql<string>`case
  when length(${unlocalized}) > 1 and substr(${unlocalized}, length(${unlocalized}), 1) = '/'
  then substr(${unlocalized}, 1, length(${unlocalized}) - 1)
  else ${unlocalized} end`;
const botScope = or(
  and(eq(stat.trafficClass, 'bot_ai'), inArray(stat.botFamily, aiFamilies)),
  and(
    eq(stat.trafficClass, 'bot_search'),
    inArray(stat.botFamily, searchProxies)
  )
);
const verified = or(
  eq(event.proof, 'provider_verified'),
  and(eq(event.family, 'googlebot'), eq(event.proof, 'google_verified'))
);
const streakStatus = sql<number>`case
  when ${event.statusCode} in (401, 403, 429) then 4
  when ${event.statusCode} >= 500 and ${event.statusCode} < 600 then 5
  else 0 end`;
const streakOrder = sql`partition by ${event.safePath}, ${event.family} order by ${event.observedAt}, ${event.id}`;
const iso = (time: number) => new Date(time).toISOString();
const floorHour = (time: number) => Math.floor(time / HOUR) * HOUR;
const ceilHour = (time: number) => Math.ceil(time / HOUR) * HOUR;

function instant(value: string | undefined) {
  if (
    !value ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(
      value
    )
  )
    return NaN;
  const calendarDate = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (
    !Number.isFinite(calendarDate.getTime()) ||
    calendarDate.toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    return NaN;
  return Date.parse(value);
}

function bounds(query: GeoQuery, now: number) {
  const snapshot = instant(query.asOf);
  const asOf = Number.isFinite(snapshot) ? Math.min(snapshot, now) : now;
  const requestedTo = instant(query.to);
  const from = instant(query.from);
  // Match the hourly traffic UI: the open bucket is provisional. Exact events
  // instead stop at the pinned asOf, even inside that bucket.
  const alignedUntil = ceilHour(asOf);
  if (
    Number.isFinite(from) &&
    Number.isFinite(requestedTo) &&
    from < requestedTo
  ) {
    const to = Math.min(requestedTo, asOf);
    const until = ceilHour(to);
    if (from >= to) return { asOf, until, since: until };
    return {
      asOf,
      until,
      since: Math.max(until - WINDOWS['90d'], floorHour(from)),
    };
  }
  const range = query.range;
  const width =
    range && Object.hasOwn(WINDOWS, range)
      ? WINDOWS[range as keyof typeof WINDOWS]
      : WINDOWS['7d'];
  return { asOf, until: alignedUntil, since: alignedUntil - width };
}

function filteredFamilies(query: GeoQuery) {
  return geoFamilies.filter((family) => {
    const bot = geoBot(family);
    return (
      bot &&
      (!query.family || family === query.family) &&
      (!query.platform || bot.platform === query.platform) &&
      (!query.purpose || bot.purpose === query.purpose)
    );
  });
}

const statusColumns = {
  '2xx': stat.status2xx,
  '3xx': stat.status3xx,
  '4xx': stat.status4xx,
  '5xx': stat.status5xx,
};

type Health = Pick<
  ReturnType<typeof crawlerHealth>,
  'host' | 'enabled' | 'dropped' | 'failed'
>;
const pairKey = (path: string, family: string) =>
  JSON.stringify([path, family]);

function lastReleases(
  markers: readonly CrawlerRelease[],
  host: string,
  until: number
) {
  const releases = new Map<string, number>();
  for (const marker of markers) {
    if (
      marker.host !== host ||
      marker.kind !== 'release' ||
      !marker.at.includes('T')
    )
      continue;
    const at = instant(marker.at);
    if (
      Number.isFinite(at) &&
      at < until &&
      at > (releases.get(marker.path) ?? -Infinity)
    )
      releases.set(marker.path, at);
  }
  return releases;
}

function matrixAlerts(rows: GeoRow[], previous: GeoRow[]): GeoReport['alerts'] {
  const alerts: GeoReport['alerts'] = [];
  const byPair = new Map(
    rows.map((row) => [pairKey(row.path, row.family), row])
  );
  const knownPaths = new Set(previous.map((row) => row.path));
  const knownPlatforms = new Set(previous.map((row) => row.platform));
  for (const { path, family, requests } of previous) {
    if (
      requests >= 10 &&
      (byPair.get(pairKey(path, family))?.requests ?? 0) <= requests / 2
    ) {
      alerts.push({ code: 'decline', path, family });
    }
  }
  for (const { path, family, platform, requests, errors } of rows) {
    if (errors >= 3 && errors / requests >= 0.2)
      alerts.push({ code: 'errors', path, family });
    if (previous.length && !knownPaths.has(path)) {
      alerts.push({ code: 'new_page', path, family });
      knownPaths.add(path);
    }
    if (previous.length && !knownPlatforms.has(platform)) {
      alerts.push({ code: 'new_platform', path: '', family });
      knownPlatforms.add(platform);
    }
  }
  return alerts;
}

export function createGeoReader(
  database: typeof db,
  getHealth: () => Health,
  now: () => number = Date.now,
  markers: readonly CrawlerRelease[] = crawlerReleases
) {
  return async function read(query: GeoQuery): Promise<GeoReport> {
    const current = now();
    const { since, until, asOf } = bounds(query, current);
    const duration = until - since;
    const { host, enabled, dropped, failed } = getHealth();
    const detailSince = Math.max(current - RETENTION, since);
    const result: GeoReport = {
      since: iso(since),
      until: iso(until),
      asOf: iso(asOf),
      detailSince: iso(detailSince),
      host,
      enabled,
      page: boundedInteger(query.page, 1, 10_000),
      pageSize: boundedInteger(query.pageSize, 25, 100),
      rows: [],
      previous: [],
      referrals: [],
      items: [],
      total: 0,
      alerts: [],
      feeds: [],
      revisits: [],
      hours: Array.from({ length: 24 }, (_, hour) => ({ hour, requests: 0 })),
    };
    if (duration === 0) return result;
    const connection = database();
    const scope = and(botScope, inArray(stat.pathGroup, publicPaths));
    const families = filteredFamilies(query);
    const status = query.status;
    const statusMetric =
      status && Object.hasOwn(statusColumns, status)
        ? statusColumns[status as keyof typeof statusColumns]
        : undefined;
    const hourMetric = statusMetric ?? stat.requests;
    const hourlyScope = and(
      scope,
      inArray(stat.botFamily, families),
      query.group ? eq(stat.pathGroup, query.group) : undefined
    );
    const readMatrix = async (
      from: number,
      to: number,
      filtered: boolean
    ): Promise<GeoRow[]> => {
      if (filtered && !families.length) return [];
      const requestsMetric = filtered ? hourMetric : stat.requests;
      const errorMetric =
        filtered && statusMetric
          ? status === '4xx' || status === '5xx'
            ? statusMetric
            : sql`0`
          : sql`${stat.status4xx} + ${stat.status5xx}`;
      const rows: {
        path: string;
        family: string;
        requests: string | null;
        errors: string | null;
        lastHour: string | null;
      }[] = await connection
        .select({
          path: stat.pathGroup,
          family: stat.botFamily,
          requests: sum(requestsMetric),
          errors: sum(errorMetric),
          lastHour: max(stat.hourBucket),
        })
        .from(stat)
        .where(
          and(
            filtered ? hourlyScope : scope,
            gte(stat.hourBucket, iso(from)),
            lt(stat.hourBucket, iso(to)),
            gt(requestsMetric, 0)
          )
        )
        .groupBy(stat.pathGroup, stat.botFamily);
      return rows
        .flatMap(({ path, family, requests, errors, lastHour }) => {
          const bot = geoBot(family);
          return bot && lastHour
            ? [
                {
                  path,
                  family,
                  ...bot,
                  requests: Number(requests),
                  errors: Number(errors),
                  lastHour,
                },
              ]
            : [];
        })
        .sort(
          (a, b) =>
            b.requests - a.requests ||
            a.path.localeCompare(b.path) ||
            a.family.localeCompare(b.family)
        );
    };
    const hours = async () => {
      if (!families.length) return;
      const utcHour = sql<string>`substr(${stat.hourBucket}, 12, 2)`;
      const rows: { utcHour: string; requests: string | null }[] =
        await connection
          .select({ utcHour, requests: sum(hourMetric) })
          .from(stat)
          .where(
            and(
              hourlyScope,
              gte(stat.hourBucket, result.since),
              lt(stat.hourBucket, result.until)
            )
          )
          .groupBy(utcHour);
      for (const row of rows) {
        const hour = result.hours[(Number(row.utcHour) + 8) % 24];
        if (hour) hour.requests = Number(row.requests);
      }
    };
    const readReferrals = async (): Promise<GeoReport['referrals']> => {
      const rows: {
        path: string;
        source: string;
        visitors: string | null;
        engaged: string | null;
      }[] = await connection
        .select({
          path: stat.pathGroup,
          source: stat.sourceHost,
          visitors: sum(stat.uniqueVisitors),
          engaged: sum(stat.engagedVisitors),
        })
        .from(stat)
        .where(
          and(
            gte(stat.hourBucket, result.since),
            lt(stat.hourBucket, result.until),
            inArray(stat.pathGroup, publicPaths),
            inArray(stat.trafficClass, ['human_passive', 'human_engaged']),
            ne(stat.deviceType, 'bot'),
            eq(stat.botFamily, ''),
            ne(stat.sourceHost, ''),
            gt(stat.uniqueVisitors, 0)
          )
        )
        .groupBy(stat.pathGroup, stat.sourceHost);
      const referrals = new Map<string, GeoReport['referrals'][number]>();
      for (const { path, source, visitors, engaged } of rows) {
        const platform = geoReferral(source);
        if (!platform) continue;
        const key = JSON.stringify([platform, path]);
        const row = referrals.get(key) ?? {
          platform,
          path,
          visitors: 0,
          engaged: 0,
        };
        row.visitors += Number(visitors);
        row.engaged += Number(engaged);
        referrals.set(key, row);
      }
      return [...referrals.values()].sort(
        (a, b) =>
          b.visitors - a.visitors ||
          a.path.localeCompare(b.path) ||
          a.platform.localeCompare(b.platform)
      );
    };
    const filtered = Boolean(
      query.group || families.length !== geoFamilies.length || statusMetric
    );
    const currentRows = readMatrix(since, until, filtered);
    const previousRows = readMatrix(since - duration, since, filtered);
    // Alerts describe the full window, not the selected subset of statuses or paths.
    const [rows, previous, referrals, alertRows, alertPrevious] =
      await Promise.all([
        currentRows,
        previousRows,
        readReferrals(),
        filtered ? readMatrix(since, until, false) : currentRows,
        filtered ? readMatrix(since - duration, since, false) : previousRows,
        hours(),
      ]);
    Object.assign(result, { rows, previous, referrals });
    result.alerts = matrixAlerts(alertRows, alertPrevious);
    const detailUntil = Math.min(until, asOf);
    const gap = dropped > 0 || failed > 0;
    if (
      !enabled ||
      !host ||
      detailSince > since ||
      detailSince >= detailUntil ||
      gap
    ) {
      result.alerts.push({ code: 'coverage', path: '', family: '' });
    }
    if (!enabled || !host || detailSince >= detailUntil) return result;
    const exactWindow = and(
      eq(event.host, host),
      gte(event.observedAt, result.detailSince),
      lt(event.observedAt, iso(detailUntil)),
      inArray(canonicalEventPath, publicPaths)
    );
    if (!gap) {
      // Run alerts use the complete observed sequence, not just errors visible in the timeline.
      const ordered = connection
        .select({
          path: event.safePath,
          family: event.family,
          statusGroup: streakStatus.as('status_group'),
          prior: sql<number>`lag(${streakStatus}, 1) over (${streakOrder})`.as(
            'prior_status'
          ),
          earlier:
            sql<number>`lag(${streakStatus}, 2) over (${streakOrder})`.as(
              'earlier_status'
            ),
        })
        .from(event)
        .where(and(exactWindow, inArray(event.family, geoFamilies), verified))
        .as('ordered_geo_events');
      const streaks: { path: string; family: string; statusGroup: number }[] =
        await connection
          .selectDistinct({
            path: ordered.path,
            family: ordered.family,
            statusGroup: ordered.statusGroup,
          })
          .from(ordered)
          .where(
            and(
              gt(ordered.statusGroup, 0),
              eq(ordered.statusGroup, ordered.prior),
              eq(ordered.statusGroup, ordered.earlier)
            )
          )
          .orderBy(ordered.path, ordered.family, ordered.statusGroup);
      for (const { path, family, statusGroup } of streaks) {
        const code = Number(statusGroup) === 4 ? 'denied' : 'errors';
        if (
          !result.alerts.some(
            (alert) =>
              alert.code === code &&
              alert.path === path &&
              alert.family === family
          )
        ) {
          result.alerts.push({ code, path, family });
        }
      }
    }
    if (!families.length) return result;
    const statusMin =
      status && /^[2-5]xx$/.test(status) ? Number(status[0]) * 100 : undefined;
    const detail = and(
      exactWindow,
      inArray(event.family, families),
      query.group ? eq(event.safePath, query.group) : undefined,
      statusMin !== undefined ? gte(event.statusCode, statusMin) : undefined,
      statusMin !== undefined
        ? lt(event.statusCode, statusMin + 100)
        : undefined
    );
    const [items, totals]: [CrawlerEvent[], { total: number }[]] =
      await Promise.all([
        connection
          .select({
            id: event.id,
            observedAt: event.observedAt,
            host: event.host,
            safePath: event.safePath,
            hasQuery: event.hasQuery,
            kind: event.kind,
            family: event.family,
            proof: event.proof,
            method: event.method,
            statusCode: event.statusCode,
            durationMs: event.durationMs,
            isHtml: event.isHtml,
          })
          .from(event)
          .where(detail)
          .orderBy(desc(event.observedAt), desc(event.id))
          .limit(result.pageSize)
          .offset((result.page - 1) * result.pageSize),
        connection.select({ total: count() }).from(event).where(detail),
      ]);
    result.items = items;
    result.total = totals[0]?.total ?? 0;
    const eligible = and(
      detail,
      eq(event.kind, 'page'),
      eq(event.hasQuery, 0),
      eq(event.method, 'GET'),
      verified,
      or(
        eq(event.statusCode, 304),
        and(eq(event.statusCode, 200), eq(event.isHtml, 1))
      )
    );
    const groups: {
      path: string;
      family: string;
      count: number;
      last: string | null;
    }[] = await connection
      .select({
        path: event.safePath,
        family: event.family,
        count: count(),
        last: max(event.observedAt),
      })
      .from(event)
      .where(eligible)
      .groupBy(event.safePath, event.family);
    if (
      !groups.length &&
      result.rows.length &&
      !query.group &&
      !query.family &&
      !query.platform &&
      !query.purpose &&
      !status &&
      !result.alerts.some(({ code }) => code === 'coverage')
    ) {
      result.alerts.push({ code: 'coverage', path: '', family: '' });
    }
    const truncated =
      groups.reduce((n, group) => n + group.count, 0) > MAX_REVISIT_EVENTS;
    const times = new Map<string, number[]>();
    if (groups.length && !truncated && !gap) {
      const observations: { path: string; family: string; at: string }[] =
        await connection
          .select({
            path: event.safePath,
            family: event.family,
            at: event.observedAt,
          })
          .from(event)
          .where(eligible)
          .orderBy(event.observedAt, event.id)
          .limit(MAX_REVISIT_EVENTS);
      for (const { path, family, at } of observations) {
        const key = pairKey(path, family);
        const samples = times.get(key) ?? [];
        samples.push(Date.parse(at));
        times.set(key, samples);
      }
    }
    const releases = lastReleases(markers, host, detailUntil);
    for (const group of groups) {
      const { path, family, count, last } = group;
      if (!last) continue;
      const at = releases.get(path);
      const samples = times.get(pairKey(path, family));
      const observations = samples?.length === count ? samples : [];
      const firstAfter =
        at !== undefined && at >= detailSince
          ? observations.find((time) => time >= at)
          : undefined;
      // Positive post-release evidence, not a continuous wait measurement:
      // process-local counters cannot establish complete capture from release time.
      if (at !== undefined || truncated)
        result.alerts.push({ code: 'coverage', path, family });
      result.revisits.push({
        path,
        family,
        count,
        last,
        medianMs: revisit(observations, null).medianMs,
        releaseAt: at === undefined ? null : iso(at),
        firstAfter: firstAfter === undefined ? null : iso(firstAfter),
      });
    }
    result.revisits.sort(
      (a, b) => a.path.localeCompare(b.path) || a.family.localeCompare(b.family)
    );
    return result;
  };
}

export const getGeoReport = createGeoReader(db, crawlerHealth);
