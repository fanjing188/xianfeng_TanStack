import type { TrafficOverviewResponse } from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';

import { count, TrafficRateChange } from './-traffic-charts';

export function TodayComparison({
  data,
}: {
  data: Pick<TrafficOverviewResponse, 'todayComparison' | 'series'>;
}) {
  const comparison = data.todayComparison;
  if (!comparison) return null;
  const { hours, currentHours, previousHours, previous } = comparison;
  if (!hours)
    return (
      <p
        data-today-comparison
        className="text-muted-foreground border-t px-4 py-3 text-xs"
      >
        {m['admin.traffic.todayWait']()}
      </p>
    );
  const closed = data.series.slice(0, hours);
  const humans = (point: (typeof closed)[number] | typeof previous) =>
    point.humanEngaged + point.humanPassive;
  const peak = closed.reduce<(typeof closed)[number] | undefined>(
    (best, point) => (!best || humans(point) > humans(best) ? point : best),
    undefined
  );
  const metrics = [
    [m['admin.traffic.humans'](), humans],
    [m['admin.traffic.center.engaged'](), (p) => p.humanEngaged],
    [m['admin.traffic.class.bot_search'](), (p) => p.botSearch],
    [m['admin.traffic.class.bot_ai'](), (p) => p.botAi],
  ] satisfies [string, (p: typeof previous) => number][];
  const complete = currentHours === hours && previousHours === hours;
  return (
    <section
      data-today-comparison
      className="bg-muted/25 space-y-2 border-t px-4 py-3"
    >
      <header className="flex flex-wrap items-center justify-between gap-1">
        <h2 className="text-xs font-semibold">
          {m['admin.traffic.todayCompare']({
            end: String(hours).padStart(2, '0') + ':00',
          })}
        </h2>
        <span className="text-muted-foreground text-xs">
          {m['admin.traffic.todayClosed']()}
        </span>
      </header>
      {complete ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 tabular-nums lg:grid-cols-4">
          {metrics.map(([label, read]) => {
            const value = closed.reduce((sum, point) => sum + read(point), 0);
            const baseline = read(previous);
            return (
              <div key={label} className="min-w-0 wrap-anywhere">
                <dt className="text-muted-foreground text-xs">{label}</dt>
                <dd className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-base font-semibold">
                    {count(value)}
                  </span>
                  <TrafficRateChange current={value} previous={baseline} />
                  <span className="text-muted-foreground text-xs">
                    {m['admin.traffic.todayPrevious']({
                      value: count(baseline),
                    })}
                  </span>
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <p className="text-muted-foreground text-sm">
          {m['admin.traffic.todayGap']({
            current: currentHours,
            previous: previousHours,
            hours,
          })}
        </p>
      )}
      {currentHours === hours && peak && humans(peak) > 0 && (
        <p className="text-muted-foreground text-xs tabular-nums">
          {m['admin.traffic.todayPeak']()} ·{' '}
          {m['admin.traffic.todayPeakTime']({
            hour: peak.bucket.slice(11, 16),
            value: count(humans(peak)),
          })}
        </p>
      )}
    </section>
  );
}
