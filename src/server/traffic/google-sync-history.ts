import { z } from 'zod';

import type { SyncProvider } from '@/modules/traffic/sync-storage';

import type { reportCredentials } from './google-connection';
import { googleSiteOrigin } from './google-site';
import { googleOAuthError, scopes } from './google-transport';
import { pacificDay, shiftDay } from './search-console-dates';

export type GoogleGrant = Extract<
  Awaited<ReturnType<typeof reportCredentials>>,
  { status: 'ok' }
>;
const tokenUrl = 'https://oauth2.googleapis.com/token';
const days = 90;
const date = z.iso.date();
const nonNegativeCount = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);
const gscDaily = z.object({
  error: z.never().optional(),
  rows: z
    .array(
      z.object({
        keys: z.tuple([date]),
        clicks: nonNegativeCount,
        impressions: nonNegativeCount,
      })
    )
    .max(days)
    .default([]),
});
const gaDaily = z.object({
  error: z.never().optional(),
  dimensionHeaders: z.tuple([z.object({ name: z.literal('date') })]),
  metricHeaders: z.tuple([z.object({ name: z.literal('sessions') })]),
  rowCount: nonNegativeCount.optional(),
  metadata: z
    .object({
      subjectToThresholding: z.boolean().optional(),
      dataLossFromOtherRow: z.boolean().optional(),
    })
    .optional(),
  rows: z
    .array(
      z.object({
        dimensionValues: z.tuple([
          z.object({ value: z.string().regex(/^\d{8}$/) }),
        ]),
        metricValues: z.tuple([
          z.object({
            value: z
              .string()
              .regex(/^\d{1,16}$/)
              .transform(Number)
              .pipe(nonNegativeCount),
          }),
        ]),
      })
    )
    .max(days)
    .default([]),
});

function uniqueDates(rows: { day: string }[]) {
  if (new Set(rows.map((row) => row.day)).size !== rows.length)
    throw new Error('invalid_history_dates');
}

export async function readGoogleHistory(
  provider: SyncProvider,
  grant: GoogleGrant,
  now: number,
  signal: AbortSignal,
  request: typeof fetch = fetch
) {
  const post = (url: string, body: BodyInit, headers: HeadersInit) =>
    request(url, {
      method: 'POST',
      body,
      headers,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    });
  const tokenResponse = await post(
    tokenUrl,
    new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: grant.clientId,
      client_secret: grant.clientSecret,
      refresh_token: grant.refreshToken,
      scope: scopes[provider],
    }),
    { 'content-type': 'application/x-www-form-urlencoded' }
  );
  if (!tokenResponse.ok) {
    if ((await googleOAuthError(tokenResponse)) === 'invalid_grant')
      await grant.onInvalidGrant?.();
    throw new Error('history_unavailable');
  }
  const token = z
    .object({
      access_token: z
        .string()
        .regex(/^[A-Za-z0-9._~+/-]+=*$/)
        .max(4096),
      token_type: z.string().regex(/^bearer$/i),
      scope: z.literal(scopes[provider]).optional(),
    })
    .parse(await tokenResponse.json());
  const headers = {
    authorization: `Bearer ${token.access_token}`,
    'content-type': 'application/json',
  };
  if (provider === 'gsc') {
    const endDate = pacificDay(now);
    const calendarStart = shiftDay(endDate, 1 - days);
    const response = await post(
      `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(grant.property)}/searchAnalytics/query`,
      JSON.stringify({
        type: 'web',
        dataState: 'final',
        aggregationType: 'byPage',
        startDate: calendarStart,
        endDate,
        dimensions: ['date'],
        rowLimit: days,
        dimensionFilterGroups: [
          {
            filters: [
              {
                dimension: 'page',
                operator: 'includingRegex',
                expression: `^${googleSiteOrigin().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`,
              },
            ],
          },
        ],
      }),
      headers
    );
    if (!response.ok) throw new Error('history_unavailable');
    const data = gscDaily.parse(await response.json());
    const rows = data.rows.map(({ keys: [day], clicks, impressions }) => {
      if (day < calendarStart || day > endDate)
        throw new Error('invalid_history_dates');
      return { day, clicks, impressions };
    });
    uniqueDates(rows);
    return {
      provider,
      collectedAt: now,
      startDate: calendarStart,
      partial: false,
      endDate,
      rows,
    } as const;
  }

  if (!/^\d{1,20}$/.test(grant.property)) throw new Error('invalid_property');
  const startDate = '90daysAgo';
  const endDate = 'yesterday';
  const response = await post(
    `https://analyticsdata.googleapis.com/v1beta/properties/${grant.property}:runReport`,
    JSON.stringify({
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: 'date' }],
      metrics: [{ name: 'sessions' }],
      dimensionFilter: {
        filter: {
          fieldName: 'hostName',
          stringFilter: {
            matchType: 'EXACT',
            value: new URL(googleSiteOrigin()).hostname,
            caseSensitive: true,
          },
        },
      },
      limit: String(days),
    }),
    headers
  );
  if (!response.ok) throw new Error('history_unavailable');
  const data = gaDaily.parse(await response.json());
  const partial = Boolean(
    data.metadata?.subjectToThresholding || data.metadata?.dataLossFromOtherRow
  );
  if ((data.rowCount ?? data.rows.length) !== data.rows.length)
    throw new Error('history_incomplete');
  const rows = data.rows.map(
    ({
      dimensionValues: [{ value }],
      metricValues: [{ value: sessions }],
    }) => ({
      day: date.parse(
        `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`
      ),
      sessions,
    })
  );
  uniqueDates(rows);
  return {
    provider,
    collectedAt: now,
    startDate,
    endDate,
    rows,
    partial,
  } as const;
}

export type GoogleHistory = Awaited<ReturnType<typeof readGoogleHistory>>;
