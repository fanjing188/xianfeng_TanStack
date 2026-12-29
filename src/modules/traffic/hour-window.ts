import {
  utcDayStart,
  type RollingRange,
  type TrafficRange,
} from '@/lib/traffic-types';

const HOUR = 3_600_000;
const rangeHours: Record<RollingRange, number> = {
  '24h': 24,
  '7d': 168,
  '30d': 720,
};

// Include the current UTC hour and the preceding N - 1 whole buckets.
export function windowStart(range: TrafficRange, asOf = Date.now()) {
  return hourWindow(range, asOf).since;
}

export function hourWindow(range: TrafficRange, asOf = Date.now()) {
  const end = (Math.floor(asOf / HOUR) + 1) * HOUR;
  return {
    since: new Date(
      range === 'today' ? utcDayStart(asOf) : end - rangeHours[range] * HOUR
    ).toISOString(),
    until: new Date(end).toISOString(),
  };
}
