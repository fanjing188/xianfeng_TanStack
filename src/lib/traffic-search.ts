import type { SearchHistorySummary } from './traffic-history';

export const searchPeriodDays = 28;
export const searchQueryLimit = 100;

export type SearchUnavailable =
  | 'unavailable'
  | 'permission_denied'
  | 'quota_limited';
export type SearchMetrics = {
  clicks: number;
  impressions: number;
  ctr: number | null;
  position: number | null;
};

export type SearchPeriod = {
  start: string;
  end: string;
  coverage?: 'unconfirmed';
  metrics: SearchMetrics | null;
  totalsStatus: 'ok' | 'empty' | 'insufficient_coverage' | SearchUnavailable;
  queriesStatus:
    | 'ok'
    | 'limited'
    | 'empty'
    | 'insufficient_coverage'
    | SearchUnavailable;
};

export type SearchPerformance =
  | { status: 'empty' | SearchUnavailable }
  | {
      status: 'ok';
      current: SearchPeriod;
      previous: SearchPeriod;
      queries: {
        query: string;
        current: SearchMetrics | null;
        previous: SearchMetrics | null;
      }[];
    };

export type SearchVerdict =
  | 'PASS'
  | 'PARTIAL'
  | 'FAIL'
  | 'NEUTRAL'
  | 'VERDICT_UNSPECIFIED';
export type SearchInspection =
  | { status: 'empty' | SearchUnavailable }
  | {
      status: 'ok';
      verdict: SearchVerdict;
      checkedAt: string;
      lastCrawlTime: string | null;
    };

export type TrafficSearchReport =
  | {
      status:
        | 'not_configured'
        | 'invalid_config'
        | 'invalid_path'
        | SearchUnavailable;
    }
  | {
      status: 'ok';
      path: string;
      performance: SearchPerformance;
      inspection: SearchInspection;
    };

export type SearchPageSummary = {
  path: string;
  performance:
    | { status: 'empty' | SearchUnavailable }
    | {
        status: 'ok';
        current: SearchPeriod;
        previous: SearchPeriod;
        queryCount: number;
      };
  inspection: SearchInspection;
};

export type TrafficSearchSummaryReport =
  | { status: 'not_configured' | SearchUnavailable }
  | {
      status: 'ok';
      pages: SearchPageSummary[];
      history: SearchHistorySummary | null;
    };

export function searchMetricDelta(
  current: number | null,
  previous: number | null
) {
  return current === null || previous === null ? null : current - previous;
}

export function isSearchUnavailable(
  status: string
): status is SearchUnavailable {
  return (
    status === 'unavailable' ||
    status === 'permission_denied' ||
    status === 'quota_limited'
  );
}
