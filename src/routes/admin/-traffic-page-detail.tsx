import { capabilities } from '@/product/capabilities';
import { ArrowLeft } from 'lucide-react';

import type { GrowthRange, TrafficGrowthResponse } from '@/lib/traffic-growth';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import { count, emptyValue, ratio, TrafficRateChange } from './-traffic-charts';
import { DetailSection } from './-traffic-directory';
import { TrafficGa } from './-traffic-ga';
import { TrafficGrowthTimeline } from './-traffic-growth-timeline';
import { TrafficMoney } from './-traffic-money';
import { Observations, publicReportGroup, ScopeSelect } from './-traffic-pages';
import { TrafficSearch } from './-traffic-search';
import { TrafficToolControls } from './-traffic-toolbar';

function PageComparison({ data }: { data: TrafficGrowthResponse }) {
  const coverage = data.todayComparison;
  if (!coverage) return null;
  const { hours, currentHours, previousHours, previousHumans } = coverage;
  if (!hours) return m['admin.traffic.todayWait']();
  if (currentHours !== hours || previousHours !== hours) {
    return m['admin.traffic.todayGap']({
      current: currentHours,
      previous: previousHours,
      hours,
    });
  }
  const closed = data.series.slice(0, hours);
  const current = closed.reduce((sum, point) => sum + point.humanTotal, 0);
  const previous = Object.values(previousHumans).reduce(
    (sum, value) => sum + value,
    0
  );
  const peak = closed.reduce((best, point) =>
    best.humanTotal >= point.humanTotal ? best : point
  );
  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
        {m['admin.traffic.detail.humanComparison']({
          end: data.previousUntil.slice(11, 16),
        })}
        <strong className="text-foreground">{count(current)}</strong>
        <span>
          {m['admin.traffic.todayPrevious']({ value: count(previous) })}
        </span>
        <TrafficRateChange current={current} previous={previous} />
      </span>
      {peak.humanTotal > 0 && (
        <span>
          {m['admin.traffic.todayPeak']()} ·{' '}
          {m['admin.traffic.todayPeakTime']({
            hour: peak.bucket.slice(11, 16),
            value: count(peak.humanTotal),
          })}
        </span>
      )}
    </>
  );
}

function PageFacts({ data }: { data: TrafficGrowthResponse }) {
  const totals = data.series.length
    ? data.series.reduce(
        (sum, point) => ({
          requests: sum.requests + point.requests,
          humanTotal: sum.humanTotal + point.humanTotal,
          humanEngaged: sum.humanEngaged + point.humanEngaged,
        }),
        { requests: 0, humanTotal: 0, humanEngaged: 0 }
      )
    : undefined;
  const metrics = [
    [m['admin.traffic.requests'](), totals?.requests],
    [m['admin.traffic.humans'](), totals?.humanTotal],
    [m['admin.traffic.center.engaged'](), totals?.humanEngaged],
    [
      m['admin.traffic.engagement_rate'](),
      totals && ratio(totals.humanEngaged, totals.humanTotal),
    ],
  ] as const;
  return (
    <section
      data-page-facts
      aria-label={m['admin.traffic.detail.factsTraffic']()}
      className="bg-card min-w-0 overflow-hidden rounded-xl border"
    >
      <dl className="grid grid-cols-2 gap-y-3 py-3 sm:grid-cols-4">
        {metrics.map(([label, value]) => (
          <div
            key={label}
            className="min-w-0 border-l px-4 first:border-l-0 max-sm:odd:border-l-0"
          >
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="mt-1 text-2xl leading-tight font-semibold tracking-tight wrap-anywhere tabular-nums">
              {typeof value === 'number' ? count(value) : (value ?? emptyValue)}
            </dd>
          </div>
        ))}
      </dl>
      {data.todayComparison && (
        <div
          data-page-comparison
          className="bg-muted/25 text-muted-foreground flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t px-4 py-2 text-xs tabular-nums"
        >
          <PageComparison data={data} />
        </div>
      )}
    </section>
  );
}

export function TrafficPageDetail({
  path,
  range,
  onPage,
  onBack,
  refresh,
  toolbarTarget,
}: {
  path: string;
  range: GrowthRange;
  onPage: (path: string) => void;
  onBack: () => void;
  refresh: number;
  toolbarTarget: HTMLElement | null;
}) {
  const supportsGrowth = Boolean(publicReportGroup(path));
  return (
    <div className="min-w-0 space-y-3">
      <h2 data-page-detail-heading tabIndex={-1} className="sr-only">
        {path}
      </h2>
      <TrafficToolControls target={toolbarTarget}>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-8 shrink-0 px-1.5"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden />
          {m['admin.traffic.detail.back']()}
        </Button>
        <div className="min-w-0 flex-1">
          <ScopeSelect required group={path} onGroup={onPage} />
        </div>
      </TrafficToolControls>
      {supportsGrowth ? (
        <TrafficGrowthTimeline
          range={range}
          fixedGroup={path}
          refreshKey={refresh}
          renderFacts={(data) => <PageFacts data={data} />}
        />
      ) : (
        <p className="text-muted-foreground text-sm">
          {m['admin.traffic.detail.untrackedPage']()}
        </p>
      )}
      {range !== '90d' && (
        <div
          data-page-reports
          className="bg-card min-w-0 divide-y overflow-hidden rounded-xl border"
        >
          {supportsGrowth && capabilities.googleTrafficSync && (
            <>
              <DetailSection
                title={m['admin.traffic.detail.gsc']()}
                basis={m['admin.traffic.detail.gscWindow']()}
              >
                <TrafficSearch path={path} flat />
              </DetailSection>
              <DetailSection
                title={m['admin.traffic.detail.ga']()}
                basis={m['admin.traffic.ga.coverage']()}
              >
                <TrafficGa range={range} group={path} embedded />
              </DetailSection>
            </>
          )}
          <DetailSection
            title={m['admin.traffic.detail.crawlers']()}
            basis={m['admin.traffic.detail.crawlerWindow']()}
            defaultOpen={!supportsGrowth}
          >
            <Observations
              key={JSON.stringify([range, refresh])}
              range={range}
              group={path}
              refresh={refresh}
            />
          </DetailSection>
          {supportsGrowth && capabilities.billing && (
            <DetailSection
              title={m['admin.traffic.detail.payments']()}
              basis={m['admin.traffic.detail.paymentWindow']()}
            >
              <TrafficMoney range={range} path={path} />
            </DetailSection>
          )}
        </div>
      )}
    </div>
  );
}
