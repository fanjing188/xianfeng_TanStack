import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';

import { db } from '@/core/db';
import {
  crawlerReleases,
  type CrawlerRelease,
} from '@/config/crawler-releases';
import { trafficCrawlerEvent as event } from '@/config/db/schema';
import {
  crawlerDiscoveryEventPaths,
  crawlerEventPathsInTrafficGroup,
} from '@/lib/crawler-event';
import { releaseTimeline, revisit } from '@/lib/crawler-revisit';
import type { CrawlerEvent, CrawlerEventsResponse } from '@/lib/crawler-types';
import { isTrafficDiscoveryPath } from '@/lib/traffic-classifier';

import { crawlerHealth } from './crawler-storage';
import { windowStart } from './hour-window';
import { boundedInteger } from './pagination';

type CrawlerEventsQuery = {
  range: string;
  group?: string;
  timeline?: boolean;
  family?: string;
  status?: string;
  asOf?: string;
  page?: number;
  pageSize?: number;
};
type Health = Pick<
  CrawlerEventsResponse,
  'enabled' | 'dropped' | 'failed' | 'lastSuccess' | 'startedAt' | 'host'
>;

const DAY_MS = 86_400_000;
const RETENTION_MS = 30 * DAY_MS;
const MAX_REVISIT_EVENTS = 10_000;

function timelineGroupScope(group?: string) {
  // Mirror the collector's hourly admission rules where the saved evidence
  // suffices: HTML, discovery files, or redirects outside /other.
  const html = eq(event.isHtml, 1);
  if (group === undefined)
    return or(
      html,
      inArray(event.safePath, crawlerDiscoveryEventPaths),
      and(
        gte(event.statusCode, 300),
        lt(event.statusCode, 400),
        notInArray(event.safePath, crawlerEventPathsInTrafficGroup('/other'))
      )
    );
  const regular = and(
    ne(event.statusCode, 404),
    inArray(event.safePath, crawlerEventPathsInTrafficGroup(group)),
    isTrafficDiscoveryPath(group)
      ? undefined
      : or(
          html,
          group !== '/other'
            ? and(gte(event.statusCode, 300), lt(event.statusCode, 400))
            : undefined
        )
  );
  if (group !== '/not-found') return regular;
  // A 404 is counted only with positive evidence of hourly admission. An
  // event's status alone does not show that the collector counted it.
  return or(
    regular,
    and(
      eq(event.statusCode, 404),
      or(html, inArray(event.safePath, crawlerDiscoveryEventPaths))
    )
  );
}

export function createCrawlerEventsReader(
  database: typeof db,
  getHealth: () => Health,
  now: () => number = Date.now,
  markers: readonly CrawlerRelease[] = crawlerReleases
) {
  return async function read({
    range,
    group,
    timeline = false,
    family,
    status,
    asOf,
    page = 1,
    pageSize = 25,
  }: CrawlerEventsQuery): Promise<CrawlerEventsResponse> {
    page = boundedInteger(page, 1, 10_000);
    pageSize = boundedInteger(pageSize, 25, 100);
    const current = now();
    const requested = asOf === undefined ? current : Date.parse(asOf);
    const until = Number.isFinite(requested)
      ? Math.min(current, requested)
      : current;
    const windowMs = (range === '24h' ? 1 : range === '30d' ? 30 : 7) * DAY_MS;
    const lower =
      timeline || range === 'today'
        ? Date.parse(
            windowStart(
              range === 'today' || range === '24h' || range === '30d'
                ? range
                : '7d',
              until
            )
          )
        : until - windowMs;
    const start = Math.max(current - RETENTION_MS, lower);
    const snapshot = new Date(until).toISOString();
    const since = new Date(start).toISOString();
    const health = getHealth();
    const target =
      !timeline && group && (family === undefined || family === 'googlebot')
        ? group
        : undefined;
    // These counters are process-local. Even with no errors, they cannot prove
    // continuity across instances, restarts or responses served before the app.
    const coverage = {
      since: start,
      asOf: until,
      coveredFrom: null,
      hasGap: health.dropped > 0 || health.failed > 0,
    };
    const base: CrawlerEventsResponse = {
      ...health,
      asOf: snapshot,
      since,
      page,
      pageSize,
      items: [],
      total: 0,
      metrics: null,
      releases: target
        ? releaseTimeline(markers, health.host, target, [], coverage)
        : [],
    };
    if (!health.enabled || !health.host || start >= until) return base;

    const window = and(
      eq(event.host, health.host),
      gte(event.observedAt, since),
      lt(event.observedAt, snapshot)
    );
    const statusMin =
      status && /^[2-5]xx$/.test(status) ? Number(status[0]) * 100 : undefined;
    const scope = and(
      window,
      timeline
        ? timelineGroupScope(group)
        : group === undefined
          ? undefined
          : eq(event.safePath, group),
      family !== undefined ? eq(event.family, family) : undefined,
      statusMin !== undefined ? gte(event.statusCode, statusMin) : undefined,
      statusMin !== undefined
        ? lt(event.statusCode, statusMin + 100)
        : undefined
    );
    const connection = database();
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
          .where(scope)
          .orderBy(desc(event.observedAt), desc(event.id))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        connection.select({ total: count() }).from(event).where(scope),
      ]);
    const response = { ...base, items, total: Number(totals[0]?.total ?? 0) };
    if (!target) return response;

    // The table's primary key guarantees distinct event IDs, not distinct times.
    // Deliberately exclude the display filters for status and pagination.
    const eligible = and(
      window,
      eq(event.safePath, target),
      eq(event.family, 'googlebot'),
      eq(event.proof, 'google_verified'),
      eq(event.method, 'GET'),
      eq(event.kind, 'page'),
      eq(event.hasQuery, 0),
      or(
        eq(event.statusCode, 304),
        and(eq(event.statusCode, 200), eq(event.isHtml, 1))
      )
    );
    const rows: { observedAt: string; statusCode: number; total: number }[] =
      await connection
        .select({
          observedAt: event.observedAt,
          statusCode: event.statusCode,
          total: sql<number>`count(*) over ()`.mapWith(Number),
        })
        .from(event)
        .where(eligible)
        .orderBy(desc(event.observedAt), desc(event.id))
        .limit(MAX_REVISIT_EVENTS);
    if (rows[0]) {
      const { observedAt, total } = rows[0];
      const truncated = total > rows.length;
      const observations = truncated
        ? []
        : rows.map((row) => ({
            at: Date.parse(row.observedAt),
            statusCode: row.statusCode,
          }));
      response.metrics = {
        count: total,
        last: Date.parse(observedAt),
        medianMs:
          truncated || coverage.hasGap
            ? null
            : revisit(
                observations.map(({ at }) => at),
                null
              ).medianMs,
        truncated,
      };
      if (!truncated && response.releases.length) {
        response.releases = releaseTimeline(
          markers,
          health.host,
          target,
          observations,
          coverage
        );
      }
    }
    return response;
  };
}

export const getCrawlerEvents = createCrawlerEventsReader(db, crawlerHealth);
