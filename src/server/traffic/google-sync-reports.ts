import { z } from 'zod';

import { syncDay, type SyncProvider } from '@/modules/traffic/sync-storage';
import type { GaReport } from '@/lib/traffic-ga';
import type { TrafficHistoryReport } from '@/lib/traffic-history';
import {
  isSearchUnavailable,
  type SearchInspection,
  type SearchPageSummary,
  type SearchPerformance,
  type TrafficSearchReport,
  type TrafficSearchSummaryReport,
} from '@/lib/traffic-search';
import type { TrafficRange } from '@/lib/traffic-types';

import { gaReport } from './ga-report';
import { reportCredentials } from './google-connection';
import { googleReportPaths, googleSiteOrigin } from './google-site';
import type { SyncCollectInput, SyncCollection } from './google-sync';
import {
  readGoogleHistory,
  type GoogleGrant,
  type GoogleHistory,
} from './google-sync-history';
import { scopes } from './google-transport';
import { createSearchConsoleReader } from './search-console';

const paths: readonly string[] = googleReportPaths;
const ranges = ['24h', '7d', '30d'] as const satisfies readonly TrafficRange[];
const indexEndpoint =
  'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const performanceKey = (path: string) => `gsc:performance:${path}`;
const inspectionKey = (path: string) => `gsc:inspection:${path}`;
const gaKey = (range: TrafficRange, group?: string) =>
  `ga4:${range}:${group ?? 'all'}`;

const count = z.number().int().nonnegative();
const day = z.iso.date();
const historyMetadata = {
  collectedAt: count,
  partial: z.boolean(),
};
const searchHistory = z.object({
  ...historyMetadata,
  startDate: day,
  endDate: day,
  rows: z.array(z.object({ day, clicks: count, impressions: count })).max(90),
});
const gaHistory = z.object({
  ...historyMetadata,
  startDate: z.union([day, z.literal('90daysAgo')]),
  endDate: z.union([day, z.literal('yesterday')]),
  rows: z.array(z.object({ day, sessions: count })).max(90),
});

const unavailableStates = [
  'unavailable',
  'permission_denied',
  'quota_limited',
] as const;
const pageSectionWithoutData = z.object({
  status: z.enum(['empty', ...unavailableStates]),
});
const periodStates = [
  'ok',
  'empty',
  'insufficient_coverage',
  ...unavailableStates,
] as const;
const searchPeriod = z.object({
  start: day,
  end: day,
  coverage: z.literal('unconfirmed').optional(),
  metrics: z
    .object({
      clicks: count,
      impressions: count,
      ctr: z.number().nonnegative().nullable(),
      position: z.number().nonnegative().nullable(),
    })
    .nullable(),
  totalsStatus: z.enum(periodStates),
  queriesStatus: z.enum([...periodStates, 'limited']),
});
const pagePerformance = z.union([
  pageSectionWithoutData,
  z
    .object({
      status: z.literal('ok'),
      current: searchPeriod,
      previous: searchPeriod,
      queries: z.array(z.unknown()),
    })
    .transform(({ status, current, previous, queries }) => ({
      status,
      current,
      previous,
      queryCount: queries.length,
    })),
]);
const pageInspection = z.union([
  pageSectionWithoutData,
  z.object({
    status: z.literal('ok'),
    verdict: z.enum([
      'PASS',
      'PARTIAL',
      'FAIL',
      'NEUTRAL',
      'VERDICT_UNSPECIFIED',
    ]),
    checkedAt: z.iso.datetime({ offset: true }),
    lastCrawlTime: z.iso.datetime({ offset: true }).nullable(),
  }),
]);

function parseHistory<T extends { rows: { day: string }[] }>(
  schema: z.ZodType<T>,
  value: unknown
): T | null {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return null;
  const { rows } = parsed.data;
  if (new Set(rows.map(({ day }) => day)).size !== rows.length) return null;
  rows.sort((a, b) => a.day.localeCompare(b.day));
  return parsed.data;
}

async function digest(parts: string[]) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(parts))
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('');
}

async function resolvedGrant(
  provider: SyncProvider
): Promise<{ grant: GoogleGrant; generation: string } | null> {
  const grant = await reportCredentials(provider);
  if (grant.status !== 'ok') return null;
  if (grant.generation) return { grant, generation: grant.generation };
  // Environment grants have no managed authorization lifecycle. Never key
  // them just by property: a rotated grant must have a distinct cache.
  const generation = await digest([
    'external',
    provider,
    googleSiteOrigin(),
    grant.property,
    grant.clientId,
    grant.clientSecret,
    grant.refreshToken,
  ]);
  return { grant, generation };
}

export async function currentGoogleGeneration(provider: SyncProvider) {
  return (await resolvedGrant(provider))?.generation ?? null;
}

function blank(): SyncCollection {
  return { succeeded: 0, failed: 0, updates: {} };
}

async function each<T>(
  items: readonly T[],
  signal: AbortSignal,
  read: (item: T) => Promise<void>
) {
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      signal.throwIfAborted();
      await read(items[cursor++]);
    }
  };
  // GA4 reports already issue several requests in parallel. Avoid monopolizing
  // property concurrency quota by allowing only two reports at a time.
  await Promise.allSettled([worker(), worker()]).then((results) => {
    // Wait for both lanes before settling the lease; never fail fast while the
    // other lane could still be submitting Google requests.
    if (results.some((result) => result.status === 'rejected'))
      throw new Error('report_collection_interrupted');
  });
}

function due(value: unknown, now: number) {
  return typeof value !== 'number' || now - value >= syncDay;
}

export async function collectSearchReports(
  input: SyncCollectInput,
  read: (path: string, inspect: boolean) => Promise<TrafficSearchReport>,
  selected: readonly string[] = paths
) {
  const result = blank();
  const inspect =
    input.mode === 'backfill' ||
    due(input.before.inspectionAttemptAt, input.startedAt);
  if (inspect) result.updates.inspectionAttemptAt = input.startedAt;
  await each(selected, input.signal, async (path) => {
    const report = await read(path, inspect).catch(() => undefined);
    if (report?.status !== 'ok') {
      result.failed += inspect ? 2 : 1;
      return;
    }
    const { performance, inspection } = report;
    if (performance.status === 'ok') {
      const sections = [performance.current, performance.previous].flatMap(
        ({ totalsStatus, queriesStatus }) => [totalsStatus, queriesStatus]
      );
      const failed = sections.filter(isSearchUnavailable).length;
      if (failed === 0) {
        result.updates[performanceKey(path)] = performance;
        result.succeeded++;
      } else {
        result.failed++;
        if (
          sections.some(
            (state) =>
              state === 'ok' || state === 'limited' || state === 'empty'
          )
        ) {
          result.succeeded++;
          // Do not splice periods from different windows or replace a good
          // coherent comparison with an incomplete result.
          if (!(performanceKey(path) in input.before))
            result.updates[performanceKey(path)] = performance;
        }
      }
    } else if (performance.status === 'empty') {
      result.updates[performanceKey(path)] = performance;
      result.succeeded++;
    } else {
      result.failed++;
    }
    if (inspect) {
      if (isSearchUnavailable(inspection.status)) {
        result.failed++;
        if (!(inspectionKey(path) in input.before))
          result.updates[inspectionKey(path)] = { status: inspection.status };
      } else {
        result.updates[inspectionKey(path)] = inspection;
        result.succeeded++;
      }
    }
  });
  return result;
}

// Pin the lease to one property and grant and share a refresh across all reports.
function pinnedGoogleTransport(
  provider: SyncProvider,
  grant: GoogleGrant,
  signal: AbortSignal
): typeof fetch {
  const tokenUrl = 'https://oauth2.googleapis.com/token';
  const reports = new Set(
    provider === 'ga4'
      ? [
          `https://analyticsdata.googleapis.com/v1beta/properties/${grant.property}:runReport`,
        ]
      : [
          indexEndpoint,
          `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(grant.property)}/searchAnalytics/query`,
        ]
  );
  let token: Promise<{ status: number; body: string }> | undefined;
  return async (url, init) => {
    if (typeof url !== 'string' || init?.method !== 'POST')
      throw new Error('unexpected_report_endpoint');
    const request = () =>
      fetch(url, {
        ...init,
        signal: init.signal ? AbortSignal.any([init.signal, signal]) : signal,
      });
    if (reports.has(url)) return request();
    if (url !== tokenUrl) throw new Error('unexpected_report_endpoint');
    const body = init.body;
    if (
      !(body instanceof URLSearchParams) ||
      body.get('grant_type') !== 'refresh_token' ||
      body.get('client_id') !== grant.clientId ||
      body.get('client_secret') !== grant.clientSecret ||
      body.get('refresh_token') !== grant.refreshToken ||
      body.get('scope') !== scopes[provider]
    )
      throw new Error('connection_changed');
    token ??= request().then(async (response) => ({
      status: response.status,
      body: await response.text(),
    }));
    const { body: payload, status } = await token;
    // Response forbids a body for these statuses.
    return new Response([204, 205, 304].includes(status) ? null : payload, {
      status,
    });
  };
}

async function collectGaReports(
  input: SyncCollectInput,
  grant: GoogleGrant,
  execute: typeof fetch
) {
  const result = blank();
  const reports = ranges.flatMap((range) =>
    [undefined, ...paths].map((group) => ({ range, group }))
  );
  await each(reports, input.signal, async ({ range, group }) => {
    const report = await gaReport(range, group, grant, execute).catch(
      () => undefined
    );
    if (report?.status !== 'ready') {
      result.failed++;
      return;
    }
    const key = gaKey(range, group);
    const previous = input.before[key] as GaReport | undefined;
    const { sessions } = report;
    const old = previous?.status === 'ready' ? previous.sessions : undefined;
    if (sessions.status === 'unavailable' || sessions.status === 'partial')
      result.failed++;
    if (sessions.status !== 'unavailable') result.succeeded++;
    result.updates[key] = {
      ...report,
      sessions:
        sessions.status === 'unavailable'
          ? (old ?? sessions)
          : sessions.status === 'partial' &&
              (old?.status === 'ready' || old?.status === 'empty')
            ? old
            : sessions,
    } satisfies GaReport;
  });
  return result;
}

export async function collectGoogleReports(
  input: SyncCollectInput
): Promise<SyncCollection> {
  const current = await resolvedGrant(input.provider);
  if (!current || current.generation !== input.generation)
    throw new Error('connection_changed');
  const { grant } = current;
  const execute = pinnedGoogleTransport(input.provider, grant, input.signal);
  let result: SyncCollection;
  if (input.provider === 'gsc') {
    const read = createSearchConsoleReader(
      { ...grant, origin: googleSiteOrigin() },
      async (url, init) => {
        if (
          url === indexEndpoint &&
          input.mode !== 'backfill' &&
          !due(input.before.inspectionAttemptAt, input.startedAt)
        )
          throw new Error('inspection_not_due');
        return execute(url, init);
      },
      () => new Date(input.startedAt)
    );
    result = await collectSearchReports(input, read);
  } else {
    result = await collectGaReports(input, grant, execute);
  }
  if (
    input.mode === 'backfill' ||
    due(input.before.historyAttemptAt, input.startedAt)
  ) {
    result.updates.historyAttemptAt = input.startedAt;
    try {
      const history = await readGoogleHistory(
        input.provider,
        grant,
        input.startedAt,
        input.signal,
        execute
      );
      if (history.partial) result.failed++;
      const previous =
        input.provider === 'gsc'
          ? parseHistory(searchHistory, input.before.history)
          : parseHistory(gaHistory, input.before.history);
      if (
        !history.partial ||
        !previous ||
        (previous.partial && history.rows.length)
      )
        result.updates.history = history;
      result.succeeded++;
    } catch {
      result.failed++;
    }
  }
  return result;
}

async function cache(provider: SyncProvider) {
  const { readGoogleSyncCache } = await import('./google-sync');
  return readGoogleSyncCache(provider);
}

export async function getSyncedSearchReport(
  path: string
): Promise<TrafficSearchReport> {
  if (!paths.includes(path)) return { status: 'invalid_path' };
  const saved = await cache('gsc').catch(() => undefined);
  if (saved === null) return { status: 'not_configured' };
  if (!saved) return { status: 'unavailable' };
  const performance = saved[performanceKey(path)] as
    | SearchPerformance
    | undefined;
  const inspection = saved[inspectionKey(path)] as SearchInspection | undefined;
  if (!performance && !inspection) return { status: 'unavailable' };
  return {
    status: 'ok',
    path,
    performance: performance ?? { status: 'unavailable' },
    inspection: inspection ?? { status: 'unavailable' },
  };
}

export async function getSyncedSearchSummary(): Promise<TrafficSearchSummaryReport> {
  const saved = await cache('gsc').catch(() => undefined);
  if (saved === null) return { status: 'not_configured' };
  if (!saved) return { status: 'unavailable' };
  const history = parseHistory(searchHistory, saved.history);
  if (
    !history &&
    !paths.some(
      (path) => performanceKey(path) in saved || inspectionKey(path) in saved
    )
  )
    return { status: 'unavailable' };
  const pages = paths.map((path): SearchPageSummary => {
    const performance = pagePerformance.safeParse(saved[performanceKey(path)]);
    const inspection = pageInspection.safeParse(saved[inspectionKey(path)]);
    return {
      path,
      performance: performance.success
        ? performance.data
        : { status: 'unavailable' },
      inspection: inspection.success
        ? inspection.data
        : { status: 'unavailable' },
    };
  });
  return { status: 'ok', pages, history };
}

export async function getSyncedHistoryReport(
  provider: SyncProvider
): Promise<TrafficHistoryReport> {
  const saved = await cache(provider).catch(() => undefined);
  if (saved === null) return { status: 'not_configured', provider };
  if (provider === 'gsc') {
    const history = parseHistory(searchHistory, saved?.history);
    if (history)
      return history.rows.length
        ? { status: 'ok', provider, history }
        : { status: 'empty', provider };
  } else {
    const history = parseHistory(gaHistory, saved?.history);
    if (history)
      return history.rows.length
        ? { status: 'ok', provider, history }
        : { status: 'empty', provider };
  }
  return { status: 'unavailable', provider };
}

export async function getSyncedGaReport(
  range: TrafficRange,
  group?: string
): Promise<GaReport> {
  if (group !== undefined && !paths.includes(group))
    return { status: 'invalid_group', range };
  const saved = await cache('ga4').catch(() => undefined);
  const scope = { range, ...(group === undefined ? {} : { group }) };
  if (saved === null) return { ...scope, status: 'not_configured' };
  const report = saved?.[gaKey(range, group)] as GaReport | undefined;
  if (report?.status !== 'ready' || !report.sessions) {
    return { ...scope, status: 'unavailable' };
  }
  return { ...scope, status: 'ready', sessions: report.sessions };
}

export async function getSyncedGoogleHistory(
  provider: SyncProvider
): Promise<GoogleHistory | null> {
  const saved = await cache(provider);
  return (saved?.history as GoogleHistory | undefined) ?? null;
}
