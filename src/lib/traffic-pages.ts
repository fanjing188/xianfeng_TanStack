import type { TrafficRange } from './traffic-types';

type TrafficPageCounts = {
  requests: number;
  humanTotal: number;
  humanEngaged: number;
  botSearch: number;
  botAi: number;
  other: number;
};

export type TrafficPagesResponse = {
  range: TrafficRange;
  /** Inclusive UTC hour bucket at the start of the window. */
  since: string;
  /** Exclusive UTC hour boundary after the ongoing hour. */
  until: string;
  /** All observed path groups in the window, regardless of filter. */
  pages: ({ pathGroup: string } & TrafficPageCounts)[];
  /** Observed UTC hours; pathGroup is '*' if unfiltered. */
  hours: ({
    bucket: string;
    humanVisitors: number;
    pathGroup: string;
  } & TrafficPageCounts)[];
  /** Top 200 by requests in the selected scope; '' means no attributed source. */
  sources: ({ sourceHost: string } & TrafficPageCounts)[];
  sourcesTruncated: boolean;
  /** Positive human request totals per UTC hour for the returned sources only. */
  channelHours: { bucket: string; sourceHost: string; humanTotal: number }[];
};

export type SourcePoint = {
  bucket: string;
  value?: number;
  previous?: number;
  ongoing: boolean;
};

/** Keep every time slot aligned. There are no zero rows in channelHours. */
export function sourceTimelines({
  range,
  since,
  until,
  channelHours,
}: Pick<TrafficPagesResponse, 'range' | 'since' | 'until' | 'channelHours'>) {
  const hour = 3_600_000;
  const duration = range === 'today' || range === '24h' ? hour : 24 * hour;
  const start = Math.floor(Date.parse(since) / duration) * duration;
  const end = Date.parse(until);
  const hosts = new Map<
    string,
    Map<number, { value: number; hours: number }>
  >();
  for (const { bucket, sourceHost, humanTotal } of channelHours) {
    const time = Math.floor(Date.parse(bucket) / duration) * duration;
    const points = hosts.get(sourceHost) ?? new Map();
    const point = points.get(time) ?? { value: 0, hours: 0 };
    point.value += humanTotal;
    point.hours++;
    points.set(time, point);
    hosts.set(sourceHost, points);
  }
  const result = new Map<string, SourcePoint[]>();
  for (const [host, points] of hosts) {
    const series: SourcePoint[] = [];
    for (let time = start; time < end; time += duration) {
      const current = points.get(time);
      const previous = points.get(time - duration);
      const ongoing = time + duration >= end;
      // A missing hour can be either no visits or no collection. Avoid a made-up delta.
      const comparable =
        !ongoing &&
        current?.hours === duration / hour &&
        previous?.hours === duration / hour;
      series.push({
        bucket: new Date(time).toISOString(),
        value: current?.value,
        previous: comparable ? previous.value : undefined,
        ongoing,
      });
    }
    result.set(host, series);
  }
  return result;
}
