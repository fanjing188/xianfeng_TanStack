import type { Channel } from './traffic-channels';
import {
  trafficRanges,
  utcDayStart,
  type TodayCoverage,
} from './traffic-types';

export const growthRanges = [...trafficRanges, '90d'] as const;
export const growthGranularities = ['hour', 'day'] as const;
export type GrowthRange = (typeof growthRanges)[number];
export type GrowthGranularity = (typeof growthGranularities)[number];

export type GrowthSeriesPoint = {
  /** UTC day (YYYY-MM-DD) or whole UTC hour (YYYY-MM-DDTHH:00:00.000Z). */
  bucket: string;
  requests: number;
  humanTotal: number;
  humanEngaged: number;
  humanPassive: number;
  /** Sum of hourly visitor estimates, without deduplication across hours. */
  humanVisitors: number;
  botSearch: number;
  botAi: number;
  botOther: number;
  /** Sitewide registration count. */
  signups: number | null;
  /** Sitewide guest reservation count. */
  guestTrials: number | null;
  /** Human requests per channel. */
  byChannel: Record<Channel, number>;
  /** Human requests from the window's top sources and __other__. */
  bySource: Record<string, number>;
  /** Sitewide human requests for the window's top pages and __other__. */
  byPage?: Record<string, number>;
};

export type GrowthSourceLanding = {
  pathGroup: string;
  humanTotal: number;
  /** Fraction of this source's human requests within the active scope. */
  share: number;
};

export type GrowthSourceRow = {
  sourceHost: string;
  channel: Channel;
  requests: number;
  humanTotal: number;
  humanEngaged: number;
  /** Null when the comparison scope lacks traffic observations. */
  previousHumanTotal: number | null;
  /** Today uses only elapsed, fully observed hours on both days. */
  deltaHuman: number | null;
  /** Null when the baseline is absent or zero. */
  deltaRate: number | null;
  topLandings: GrowthSourceLanding[];
  signups: number | null;
};

export type GrowthMarker = {
  bucket: string;
  at: string;
  kind: 'release' | 'index_request';
  path: string;
  label: string;
};

export type TrafficGrowthResponse = {
  range: GrowthRange;
  granularity: GrowthGranularity;
  group: string | null;
  selectedBucket: string | null;
  since: string;
  until: string;
  /** Full range comparison bounds. A selected bucket uses its immediate predecessor. */
  previousSince: string;
  previousUntil: string;
  /** Coverage of the comparison used for the attribution rows. */
  hasPreviousData: boolean;
  /** Only for a single page's full UTC day, independent of source ranking limits. */
  todayComparison?: TodayCoverage;
  sourcesTruncated: boolean;
  topSources: string[];
  topPages: string[];
  series: GrowthSeriesPoint[];
  sources: GrowthSourceRow[];
  markers: GrowthMarker[];
};

export type DailyPaymentPoint = {
  bucket: string;
  paidOrders: number;
};

export type DailyPaymentsReport = {
  range: GrowthRange;
  granularity: GrowthGranularity;
  group: string | null;
  from: string;
  to: string;
  points: DailyPaymentPoint[];
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const rangeDays: Record<Exclude<GrowthRange, 'today'>, number> = {
  '24h': 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

export function growthGranularity(
  range: GrowthRange,
  requested?: GrowthGranularity
): GrowthGranularity {
  if (range === 'today' || range === '24h') return 'hour';
  return range === '7d' && requested === 'hour' ? 'hour' : 'day';
}

/** Include the current UTC bucket and the preceding buckets in the range. */
export function growthWindow(
  range: GrowthRange,
  requested?: GrowthGranularity,
  now = Date.now()
) {
  const granularity = growthGranularity(range, requested);
  const bucketMs = granularity === 'hour' ? HOUR : DAY;
  const until = (Math.floor(now / bucketMs) + 1) * bucketMs;
  const windowMs =
    range === 'today' ? until - utcDayStart(now) : rangeDays[range] * DAY;
  const since = until - windowMs;
  return {
    granularity,
    bucketMs,
    since,
    until,
    previousSince: since - windowMs,
  };
}

export function growthBucket(
  instant: number | Date | string,
  granularity: GrowthGranularity
) {
  const iso = new Date(instant).toISOString();
  return granularity === 'day'
    ? iso.slice(0, 10)
    : iso.slice(0, 13) + ':00:00.000Z';
}
