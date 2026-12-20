import { z } from 'zod';

import {
  isSearchUnavailable,
  searchPeriodDays,
  searchQueryLimit,
  type SearchInspection,
  type SearchMetrics,
  type SearchPerformance,
  type SearchPeriod,
  type SearchUnavailable,
  type TrafficSearchReport,
} from '@/lib/traffic-search';

import { googleReportPaths } from './google-site';
import { googleOAuthError, scopes } from './google-transport';
import { pacificDay, shiftDay } from './search-console-dates';

type Settings = {
  origin: string;
  property: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  onInvalidGrant?: () => Promise<void> | void;
};
type Transport = (
  url: string,
  init: RequestInit
) => Promise<Response> | Response;
type Remote<T> = { status: 'ok'; value: T } | { status: SearchUnavailable };
const tokenUrl = 'https://oauth2.googleapis.com/token';
const inspectionUrl =
  'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const date = z.iso.date();
const probeSchema = z.object({
  error: z.never().optional(),
  rows: z
    .array(z.object({ keys: z.tuple([date]) }))
    .max(90)
    .default([]),
  metadata: z.object({ firstIncompleteDate: date.optional() }).optional(),
});
const metricsRow = z.object({
  keys: z.array(z.string()).min(1).max(2),
  clicks: z.number().int().nonnegative(),
  impressions: z.number().int().nonnegative(),
  position: z.number().nonnegative(),
});
const reportSchema = z.object({
  error: z.never().optional(),
  rows: z.array(metricsRow).max(searchQueryLimit).default([]),
});
const tokenSchema = z.object({
  access_token: z
    .string()
    .regex(/^[A-Za-z0-9._~+/-]+=*$/)
    .max(4096),
  token_type: z
    .string()
    .regex(/^bearer$/i)
    .optional(),
  scope: z.literal(scopes.gsc).optional(),
  expires_in: z.number().int().positive().optional(),
});
const inspectionSchema = z.object({
  error: z.never().optional(),
  inspectionResult: z.object({
    indexStatusResult: z
      .object({
        verdict: z
          .enum(['PASS', 'PARTIAL', 'FAIL', 'NEUTRAL', 'VERDICT_UNSPECIFIED'])
          .optional(),
        // Missing or malformed ancillary metadata must not erase a valid verdict.
        lastCrawlTime: z.iso.datetime({ offset: true }).nullish().catch(null),
      })
      .optional(),
  }),
});

const inspectionError = z.object({
  error: z.object({
    status: z.string().optional(),
    details: z.array(z.object({ reason: z.string().optional() })).optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

async function inspectionForbidden(
  response: Response
): Promise<SearchUnavailable> {
  const result = inspectionError.safeParse(
    await response.json().catch(() => undefined)
  );
  if (!result.success) return 'permission_denied';
  const { status, details = [], errors = [] } = result.data.error;
  const reasons = new Set([...details, ...errors].map(({ reason }) => reason));
  if (
    status === 'RESOURCE_EXHAUSTED' ||
    [
      'RATE_LIMIT_EXCEEDED',
      'QUOTA_EXCEEDED',
      'dailyLimitExceeded',
      'quotaExceeded',
      'rateLimitExceeded',
      'userRateLimitExceeded',
    ].some((reason) => reasons.has(reason))
  )
    return 'quota_limited';
  if (reasons.has('SERVICE_DISABLED') || reasons.has('accessNotConfigured'))
    return 'unavailable';
  return 'permission_denied';
}

function searchMetrics({
  clicks,
  impressions,
  position,
}: z.infer<typeof metricsRow>): SearchMetrics {
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : null,
    position: impressions ? position : null,
  };
}

export function createSearchConsoleReader(
  {
    origin,
    property,
    clientId,
    clientSecret,
    refreshToken,
    onInvalidGrant,
  }: Settings,
  request: Transport = fetch,
  clock = () => new Date()
) {
  const site = URL.parse(origin);
  const configuration =
    !property || !clientId || !clientSecret || !refreshToken
      ? 'not_configured'
      : !site ||
          site.protocol !== 'https:' ||
          site.origin !== origin ||
          site.port ||
          (property !== `sc-domain:${site.hostname}` &&
            property !== `${origin}/`)
        ? 'invalid_config'
        : 'ok';
  const searchUrl = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`;

  async function post<T>(
    url: string,
    schema: z.ZodType<T>,
    body: object,
    token?: string
  ): Promise<Remote<T>> {
    try {
      const response = await request(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(url === inspectionUrl ? 20000 : 5000),
        headers: token
          ? {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            }
          : { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: token ? JSON.stringify(body) : (body as URLSearchParams),
      });
      if (response.status === 429) return { status: 'quota_limited' };
      if (response.status === 403 && url === inspectionUrl)
        return { status: await inspectionForbidden(response) };
      if (response.status === 401 || response.status === 403)
        return { status: 'permission_denied' };
      if (url === tokenUrl && response.status === 400) {
        const rejection = await googleOAuthError(response);
        if (rejection === 'invalid_grant') await onInvalidGrant?.();
        if (rejection) return { status: 'permission_denied' };
      }
      if (!response.ok) return { status: 'unavailable' };
      const parsed = schema.safeParse(await response.json());
      return parsed.success
        ? { status: 'ok', value: parsed.data }
        : { status: 'unavailable' };
    } catch {
      return { status: 'unavailable' };
    }
  }

  function memo<K, V>(load: (key: K) => Promise<V>, ttl: (value: V) => number) {
    const entries = new Map<K, { expires: number; value: Promise<V> }>();
    return (key: K) => {
      const previous = entries.get(key);
      if (previous && clock().getTime() < previous.expires)
        return previous.value;
      const entry = { expires: Infinity, value: load(key) };
      entries.set(key, entry);
      void entry.value.then(
        (value) => {
          entry.expires = clock().getTime() + ttl(value);
        },
        () => {
          entries.delete(key);
        }
      );
      return entry.value;
    };
  }
  const token = memo(
    () =>
      post(
        tokenUrl,
        tokenSchema,
        new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          scope: scopes.gsc,
        })
      ),
    (result) =>
      result.status === 'ok'
        ? Math.max(0, Math.min(3600, result.value.expires_in ?? 60) - 30) * 1000
        : 60_000
  );

  async function coverage(bearer: string) {
    const endDate = pacificDay(clock());
    const startDate = shiftDay(endDate, -89);
    // Domain properties can include other hosts; filter before aggregating by date.
    const canonicalPage = `^${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`;
    const input = {
      type: 'web',
      startDate,
      endDate,
      dimensions: ['date'],
      aggregationType: 'byPage',
      dimensionFilterGroups: [
        {
          filters: [
            {
              dimension: 'page',
              operator: 'includingRegex',
              expression: canonicalPage,
            },
          ],
        },
      ],
      rowLimit: 90,
    };
    const [all, final] = await Promise.all([
      post(searchUrl, probeSchema, { ...input, dataState: 'all' }, bearer),
      post(searchUrl, probeSchema, { ...input, dataState: 'final' }, bearer),
    ]);
    if (final.status !== 'ok') return final;
    // Final is authoritative when the optional preliminary probe has no metadata.
    const incomplete =
      all.status === 'ok' ? all.value.metadata?.firstIncompleteDate : undefined;
    const days = final.value.rows
      .map(({ keys }) => keys[0])
      .filter(
        (day) =>
          day >= startDate &&
          day <= endDate &&
          (!incomplete || day < incomplete)
      )
      .sort();
    return { status: 'ok', first: days[0], last: days.at(-1) } as const;
  }
  const cachedCoverage = memo(
    async (_: undefined) => {
      const auth = await token(undefined);
      return auth.status === 'ok' ? coverage(auth.value.access_token) : auth;
    },
    (result) => (result.status === 'ok' ? 15 * 60_000 : 60_000)
  );

  async function readPeriod(
    url: string,
    end: string,
    first: string,
    bearer: string,
    baseline: boolean
  ) {
    const start = shiftDay(end, 1 - searchPeriodDays);
    const period: SearchPeriod = {
      start,
      end,
      metrics: null,
      totalsStatus: 'insufficient_coverage',
      queriesStatus: 'insufficient_coverage',
    };
    const queries = new Map<string, SearchMetrics>();
    // No observed site history reaching the start: show available current
    // rows, but don't compare against a potentially partial baseline.
    if (first > start) {
      if (baseline) return { period, queries };
      period.coverage = 'unconfirmed';
    }
    const input = {
      startDate: start,
      endDate: end,
      type: 'web',
      dataState: 'final',
      aggregationType: 'byPage',
      dimensionFilterGroups: [
        {
          filters: [{ dimension: 'page', operator: 'equals', expression: url }],
        },
      ],
    };
    const [total, details] = await Promise.all([
      post(
        searchUrl,
        reportSchema,
        { ...input, dimensions: ['page'], rowLimit: 1 },
        bearer
      ),
      post(
        searchUrl,
        reportSchema,
        { ...input, dimensions: ['page', 'query'], rowLimit: searchQueryLimit },
        bearer
      ),
    ]);
    if (total.status !== 'ok') period.totalsStatus = total.status;
    else if (total.value.rows.length === 0) period.totalsStatus = 'empty';
    else if (
      total.value.rows.length !== 1 ||
      total.value.rows[0].keys.length !== 1 ||
      total.value.rows[0].keys[0] !== url
    )
      period.totalsStatus = 'unavailable';
    else {
      period.totalsStatus = 'ok';
      period.metrics = searchMetrics(total.value.rows[0]);
    }
    if (details.status !== 'ok') period.queriesStatus = details.status;
    else {
      for (const row of details.value.rows) {
        const [page, query] = row.keys;
        if (
          page !== url ||
          !query ||
          query.length > 500 ||
          queries.has(query)
        ) {
          queries.clear();
          period.queriesStatus = 'unavailable';
          return { period, queries };
        }
        queries.set(query, searchMetrics(row));
      }
      period.queriesStatus =
        queries.size === searchQueryLimit
          ? 'limited'
          : queries.size
            ? 'ok'
            : 'empty';
    }
    return { period, queries };
  }

  const performance = memo(
    async (url: string): Promise<SearchPerformance> => {
      const bounds = await cachedCoverage(undefined);
      if (bounds.status !== 'ok') return { status: bounds.status };
      if (!bounds.first || !bounds.last) return { status: 'empty' };
      const auth = await token(undefined);
      if (auth.status !== 'ok') return { status: auth.status };
      const [current, previous] = await Promise.all([
        readPeriod(
          url,
          bounds.last,
          bounds.first,
          auth.value.access_token,
          false
        ),
        readPeriod(
          url,
          shiftDay(bounds.last, -searchPeriodDays),
          bounds.first,
          auth.value.access_token,
          true
        ),
      ]);
      const queries = [
        ...new Set([...current.queries.keys(), ...previous.queries.keys()]),
      ].map((query) => ({
        query,
        current: current.queries.get(query) ?? null,
        previous: previous.queries.get(query) ?? null,
      }));
      return {
        status: 'ok',
        current: current.period,
        previous: previous.period,
        queries,
      };
    },
    (result) =>
      result.status === 'ok' &&
      [result.current, result.previous].every(
        (period) =>
          ![period.totalsStatus, period.queriesStatus].some(isSearchUnavailable)
      )
        ? 15 * 60_000
        : 60_000
  );

  const inspect = memo(
    async (url: string): Promise<SearchInspection> => {
      const auth = await token(undefined);
      if (auth.status !== 'ok') return { status: auth.status };
      const result = await post(
        inspectionUrl,
        inspectionSchema,
        { inspectionUrl: url, siteUrl: property },
        auth.value.access_token
      );
      if (result.status !== 'ok') return { status: result.status };
      const inspection = result.value.inspectionResult.indexStatusResult;
      if (!inspection?.verdict) return { status: 'empty' };
      return {
        status: 'ok',
        verdict: inspection.verdict,
        lastCrawlTime: inspection.lastCrawlTime ?? null,
        checkedAt: clock().toISOString(),
      };
    },
    (result) =>
      result.status === 'ok' || result.status === 'empty'
        ? 12 * 60 * 60_000
        : 60_000
  );

  return async (path: string): Promise<TrafficSearchReport> => {
    if (!googleReportPaths.includes(path)) return { status: 'invalid_path' };
    if (configuration !== 'ok') return { status: configuration };
    const url = `${origin}${path}`;
    const [search, inspection] = await Promise.all([
      performance(url),
      inspect(url),
    ]);
    return { status: 'ok', path, performance: search, inspection };
  };
}
