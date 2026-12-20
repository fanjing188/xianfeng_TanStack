import type { GaReport, GaSection, GaSessionSource } from '@/lib/traffic-ga';
import type { TrafficRange } from '@/lib/traffic-types';

import { googleReportPaths, googleSiteOrigin } from './google-site';
import type { GoogleGrant } from './google-sync-history';
import { googleOAuthError, scopes } from './google-transport';

const analyticsBase = 'https://analyticsdata.googleapis.com';
const dateStarts = { '24h': 'yesterday', '7d': '7daysAgo', '30d': '30daysAgo' };
// UTM source and medium are free text in GA, not safe display labels. Only
// known values are returned; arbitrary URLs, identifiers and campaign names never are.
const sources = new Set([
  '(direct)',
  '(not set)',
  'google',
  'bing',
  'yahoo',
  'duckduckgo',
  'baidu',
  'yandex',
  'chatgpt.com',
  'perplexity.ai',
  'claude.ai',
  'gemini.google.com',
  'copilot.microsoft.com',
  'facebook',
  'facebook.com',
  'm.facebook.com',
  'l.facebook.com',
  'instagram',
  'instagram.com',
  'l.instagram.com',
  'youtube',
  'youtube.com',
  'tiktok',
  'tiktok.com',
  'linkedin',
  'linkedin.com',
  'pinterest',
  'pinterest.com',
  'reddit',
  'reddit.com',
  'x.com',
  't.co',
  'twitter',
  'twitter.com',
  'github.com',
  'producthunt.com',
  'news.ycombinator.com',
  'medium.com',
]);
const media = new Set([
  '(none)',
  '(not set)',
  'organic',
  'referral',
  'cpc',
  'ppc',
  'paid',
  'paid_social',
  'social',
  'email',
  'display',
  'affiliate',
  'video',
  'banner',
]);

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function values(value: unknown, key: 'name' | 'value'): unknown[] {
  return Array.isArray(value) ? value.map((item) => object(item)[key]) : [];
}

type Transport = (
  url: string,
  init: RequestInit
) => Response | Promise<Response>;

function send(
  execute: Transport,
  url: string,
  headers: HeadersInit,
  body: BodyInit
) {
  return execute(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
    headers,
    body,
  });
}

async function post(
  execute: Transport,
  url: string,
  headers: HeadersInit,
  body: BodyInit,
  onInvalidGrant?: () => Promise<void>
): Promise<unknown> {
  const response = await send(execute, url, headers, body);
  if (!response.ok) {
    if (
      onInvalidGrant &&
      (await googleOAuthError(response)) === 'invalid_grant'
    )
      await onInvalidGrant();
    return null;
  }
  return response.json();
}

function count(value: unknown) {
  if (typeof value !== 'string' || !value || /\D/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function inList(fieldName: string, list: string[]) {
  return {
    filter: { fieldName, inListFilter: { values: list, caseSensitive: true } },
  };
}

type Cell = { dimensions: string[]; count: number };

function decode(
  raw: unknown,
  dimensions: string[],
  metric: string
): GaSection<Cell> {
  const data = object(raw);
  if (
    JSON.stringify(values(data.dimensionHeaders, 'name')) !==
      JSON.stringify(dimensions) ||
    JSON.stringify(values(data.metricHeaders, 'name')) !==
      JSON.stringify([metric]) ||
    (data.rows !== undefined && !Array.isArray(data.rows))
  )
    return { status: 'unavailable' };

  const input: unknown[] = Array.isArray(data.rows) ? data.rows : [];
  const meta = object(data.metadata);
  let partial =
    meta.subjectToThresholding === true ||
    meta.dataLossFromOtherRow === true ||
    (Array.isArray(meta.samplingMetadatas) &&
      meta.samplingMetadatas.length > 0) ||
    (data.rowCount !== undefined && data.rowCount !== input.length);
  const seen = new Map<string, Cell | null>();
  for (const item of input) {
    const row = object(item);
    const keys = values(row.dimensionValues, 'value');
    const metrics = values(row.metricValues, 'value');
    const amount = count(metrics[0]);
    if (
      keys.length !== dimensions.length ||
      !keys.every((key): key is string => typeof key === 'string') ||
      metrics.length !== 1 ||
      amount === null
    ) {
      partial = true;
      continue;
    }
    const key = JSON.stringify(keys);
    if (seen.has(key)) {
      seen.set(key, null);
      partial = true;
    } else {
      seen.set(key, { dimensions: keys, count: amount });
    }
  }
  const rows = [...seen.values()].filter((row) => row !== null);
  return rows.length
    ? { status: partial ? 'partial' : 'ready', rows }
    : { status: partial ? 'unavailable' : 'empty' };
}

function projected<T>(
  data: GaSection<Cell>,
  projection: (rows: Cell[]) => { rows: T[]; missing: boolean }
): GaSection<T> {
  if (!('rows' in data)) return data;
  const { rows, missing } = projection(data.rows);
  if (!rows.length) return { status: 'unavailable' };
  return {
    status: missing || data.status === 'partial' ? 'partial' : 'ready',
    rows,
  };
}

function sessionsReport(
  data: GaSection<Cell>,
  landings: string[]
): GaSection<GaSessionSource> {
  return projected(data, (cells) => {
    const rows = cells.flatMap(
      ({ dimensions: [source, medium, landing], count }) =>
        sources.has(source) && media.has(medium) && landings.includes(landing)
          ? [{ source, medium, landing, sessions: count }]
          : []
    );
    return { rows, missing: rows.length !== cells.length };
  });
}

export async function gaReport(
  range: TrafficRange,
  group: string | undefined,
  grant: GoogleGrant,
  execute: Transport = fetch
): Promise<GaReport> {
  if (group !== undefined && !googleReportPaths.includes(group))
    return { status: 'invalid_group', range };
  const scope = { range, ...(group === undefined ? {} : { group }) };
  const { property, clientId, clientSecret, refreshToken } = grant;
  if (!/^[1-9]\d{0,19}$/.test(property))
    return { ...scope, status: 'unavailable' };

  const token = object(
    await post(
      execute,
      'https://oauth2.googleapis.com/token',
      { 'content-type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        scope: scopes.ga4,
      }),
      grant.onInvalidGrant
    ).catch(() => null)
  );
  if (
    typeof token.access_token !== 'string' ||
    token.access_token.length > 4096 ||
    !/^[A-Za-z0-9._~+/-]+=*$/.test(token.access_token) ||
    typeof token.token_type !== 'string' ||
    token.token_type.toLowerCase() !== 'bearer' ||
    (token.scope !== undefined && token.scope !== scopes.ga4)
  )
    return { ...scope, status: 'unavailable' };

  const dimensions = ['sessionSource', 'sessionMedium', 'landingPage'];
  const landings = group === undefined ? googleReportPaths : [group];
  const host = new URL(googleSiteOrigin()).hostname;
  const endpoint = `${analyticsBase}/v1beta/properties/${property}:runReport`;
  const data = await post(
    execute,
    endpoint,
    {
      'content-type': 'application/json',
      authorization: `Bearer ${token.access_token}`,
    },
    JSON.stringify({
      dateRanges: [{ startDate: dateStarts[range], endDate: 'yesterday' }],
      dimensions: dimensions.map((name) => ({ name })),
      metrics: [{ name: 'sessions' }],
      dimensionFilter: {
        andGroup: {
          expressions: [
            inList('hostName', [host]),
            inList('landingPage', landings),
          ],
        },
      },
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: '25',
    })
  ).catch(() => null);

  return {
    ...scope,
    status: 'ready',
    sessions: sessionsReport(decode(data, dimensions, 'sessions'), landings),
  };
}
