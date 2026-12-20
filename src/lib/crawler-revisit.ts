import { z } from 'zod';

import type { CrawlerRelease } from '@/config/crawler-releases';
import type { CrawlerEventsResponse } from '@/lib/crawler-types';

export function revisit(times: readonly number[], releasedAt: number | null) {
  const ordered = [...times].sort((a, b) => a - b);
  const gaps = ordered.slice(1).map((time, i) => time - ordered[i]!);
  gaps.sort((a, b) => a - b);
  const n = gaps.length;
  const first =
    releasedAt === null ? undefined : ordered.find((t) => t >= releasedAt);
  return {
    count: ordered.length,
    last: ordered.at(-1) ?? null,
    medianMs: n
      ? (gaps[Math.floor((n - 1) / 2)]! + gaps[Math.floor(n / 2)]!) / 2
      : null,
    waitMs:
      first === undefined || releasedAt === null ? null : first - releasedAt,
  };
}

type Coverage = {
  since: number;
  asOf: number;
  coveredFrom: number | null;
  hasGap: boolean;
};
type Observation = { at: number; statusCode: number };
const releaseInstant = z.iso.datetime({ offset: true });

export function releaseTimeline(
  markers: readonly CrawlerRelease[],
  host: string,
  path: string,
  observations: readonly Observation[],
  coverage: Coverage
): CrawlerEventsResponse['releases'] {
  const relevant = markers
    .filter(
      (marker) =>
        marker.host === host &&
        marker.path === path &&
        releaseInstant.safeParse(marker.at).success
    )
    .map((marker) => ({ marker, start: Date.parse(marker.at) }))
    .filter(({ start }) => start < coverage.asOf)
    .sort((a, b) => a.start - b.start);
  const ordered = [...observations].sort((a, b) => a.at - b.at);
  return relevant.map(({ marker: { path, kind, revision }, start }) => {
    const next = relevant.find(
      ({ marker, start: time }) => marker.kind === 'release' && time > start
    );
    const end = next?.start ?? coverage.asOf;
    const from = Math.max(start, coverage.since);
    const interval = ordered.filter(
      (observation) => observation.at >= from && observation.at < end
    );
    const first = interval[0]?.at ?? null;
    const first200 =
      interval.find((observation) => observation.statusCode === 200)?.at ??
      null;
    const incomplete =
      coverage.coveredFrom === null ||
      coverage.coveredFrom > start ||
      coverage.hasGap ||
      coverage.since > start;
    return {
      at: new Date(start).toISOString(),
      path,
      kind,
      revision,
      first,
      first200,
      waitMs: incomplete || first === null ? null : first - start,
      state: incomplete
        ? 'incomplete'
        : first !== null
          ? 'observed'
          : next
            ? 'superseded'
            : 'waiting',
    };
  });
}
