import { useState, type ReactNode } from 'react';
import { capabilities } from '@/product/capabilities';
import { ArrowLeft } from 'lucide-react';

import type { GrowthRange, TrafficGrowthResponse } from '@/lib/traffic-growth';
import type { TrafficRange } from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { count } from './-traffic-charts';
import { TrafficGa, useTrafficGa } from './-traffic-ga';
import { TrafficGrowthTimeline } from './-traffic-growth-timeline';
import { trafficAccessStatus } from './-traffic-history';
import {
  formatPaymentAmount,
  paymentReportError,
  TrafficMoney,
  useTrafficMoney,
} from './-traffic-money';
import { Observations, publicReportGroup, ScopeSelect } from './-traffic-pages';
import {
  IndexStatusBadge,
  TrafficSearch,
  useTrafficSearch,
} from './-traffic-search';

function DetailSection({
  title,
  basis,
  children,
}: {
  title: string;
  basis: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-2" aria-label={title}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="text-muted-foreground text-xs">{basis}</p>
      </header>
      {children}
    </section>
  );
}

const rangeLabels = {
  '24h': m['admin.analytics.range_24h'],
  '7d': m['admin.analytics.range_7d'],
  '30d': m['admin.analytics.range_30d'],
  '90d': m['admin.traffic.detail.range90'],
};

function FactsCard({
  title,
  children,
  badge,
}: {
  title: string;
  children: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="bg-card min-w-0 space-y-0.5 rounded-lg border p-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {badge}
      </div>
      {children}
    </section>
  );
}

function FactsBasis({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground text-xs">{children}</p>;
}

function FactsValues({
  values,
}: {
  values: [string, number | string | null | undefined][];
}) {
  return (
    <dl className="space-y-0.5 text-xs">
      {values.map(([label, value]) => (
        <div
          key={label}
          className="flex flex-wrap items-baseline justify-between gap-x-1.5"
        >
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular-nums">
            {typeof value === 'number' ? count(value) : (value ?? '—')}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function GrowthFacts({
  data,
  range,
}: {
  data?: TrafficGrowthResponse;
  range: GrowthRange;
}) {
  const totals = data?.series.length
    ? data.series.reduce(
        (sum, point) => ({
          requests: sum.requests + point.requests,
          humanTotal: sum.humanTotal + point.humanTotal,
          humanEngaged: sum.humanEngaged + point.humanEngaged,
        }),
        { requests: 0, humanTotal: 0, humanEngaged: 0 }
      )
    : undefined;
  return (
    <>
      <FactsBasis>
        {m['admin.traffic.detail.factsTrafficBasis']({
          range: rangeLabels[range](),
        })}
      </FactsBasis>
      <FactsValues
        values={[
          [m['admin.traffic.requests'](), totals?.requests],
          [m['admin.traffic.humans'](), totals?.humanTotal],
          [m['admin.traffic.center.engaged'](), totals?.humanEngaged],
        ]}
      />
    </>
  );
}

function SearchFacts({ path }: { path: string }) {
  const report = useTrafficSearch(path);
  const snapshot =
    report.isSuccess && report.data?.status === 'ok' ? report.data : undefined;
  const period =
    snapshot?.performance.status === 'ok'
      ? snapshot.performance.current
      : undefined;
  return (
    <FactsCard
      title={m['admin.traffic.detail.factsSearch']()}
      badge={
        <IndexStatusBadge
          inspection={snapshot?.inspection ?? { status: 'unavailable' }}
        />
      }
    >
      <FactsBasis>
        {period
          ? period.start + ' – ' + period.end
          : m['admin.traffic.detail.factsSearchBasis']()}
      </FactsBasis>
      <FactsValues
        values={[
          [m['admin.traffic.search.clicks'](), period?.metrics?.clicks],
          [
            m['admin.traffic.search.impressions'](),
            period?.metrics?.impressions,
          ],
        ]}
      />
    </FactsCard>
  );
}

function GaFacts({ path, range }: { path: string; range: TrafficRange }) {
  const report = useTrafficGa(range, path);
  const sessions =
    report.isSuccess && report.data.status === 'ready'
      ? report.data.sessions
      : undefined;
  return (
    <FactsCard title={m['admin.traffic.detail.factsGa']()}>
      <FactsBasis>
        {range === '24h'
          ? m['admin.traffic.detail.factsGaPreviousDay']()
          : m['admin.traffic.detail.factsGaBasis']({
              range: rangeLabels[range](),
            })}
      </FactsBasis>
      <FactsValues
        values={[
          [
            m['admin.traffic.ga.sessions'](),
            sessions && 'rows' in sessions
              ? sessions.rows.reduce((total, row) => total + row.sessions, 0)
              : undefined,
          ],
        ]}
      />
    </FactsCard>
  );
}

function PaymentFacts({ path, range }: { path: string; range: TrafficRange }) {
  const report = useTrafficMoney(range, path);
  const rows = report.isSuccess ? report.data.byLanding : undefined;
  const locale = getLocale();
  return (
    <FactsCard title={m['admin.traffic.detail.factsPayment']()}>
      <FactsBasis>
        {m['admin.traffic.detail.factsPaymentBasis']({
          range: rangeLabels[range](),
        })}
      </FactsBasis>
      {report.isError ? (
        <p className="text-destructive text-xs">
          {trafficAccessStatus(report.error) === 'denied'
            ? m['admin.traffic.detail.paymentNoPermission']()
            : paymentReportError(report.error)}
        </p>
      ) : (
        <FactsValues
          values={[
            [
              m['admin.traffic.money.paid_orders'](),
              rows?.reduce((total, row) => total + row.paidOrders, 0),
            ],
            [
              m['admin.traffic.money.net'](),
              rows
                ?.filter((row) => row.net !== null && row.currency !== null)
                .map((row) =>
                  formatPaymentAmount(locale, row.currency, row.net, true)
                )
                .join(' · ') || undefined,
            ],
          ]}
        />
      )}
    </FactsCard>
  );
}

export function TrafficPageDetail({
  path,
  range,
  onPage,
  onBack,
  refresh,
}: {
  path: string;
  range: TrafficRange;
  onPage: (path: string) => void;
  onBack: () => void;
  refresh: number;
}) {
  const [periodTarget, setPeriodTarget] = useState<HTMLDivElement | null>(null);
  const [factsTarget, setFactsTarget] = useState<HTMLDivElement | null>(null);
  const supportsGrowth = Boolean(publicReportGroup(path));
  return (
    <div className="min-w-0 space-y-3">
      <header
        data-traffic-context-toolbar
        className="flex min-w-0 items-center gap-1.5 sm:gap-3"
      >
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="shrink-0 px-1.5 sm:px-2.5"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden />
          {m['admin.traffic.detail.back']()}
        </Button>
        <h2
          data-page-detail-heading
          tabIndex={-1}
          title={path}
          className="sr-only"
        >
          {path}
        </h2>
        <div className="flex min-w-0 flex-1 items-center">
          <ScopeSelect required group={path} onGroup={onPage} />
        </div>
        <div ref={setPeriodTarget} className="contents" />
      </header>
      <div
        data-page-facts
        className="grid min-w-0 grid-cols-2 gap-2 lg:grid-cols-4"
      >
        <FactsCard title={m['admin.traffic.detail.factsTraffic']()}>
          {supportsGrowth ? (
            <div ref={setFactsTarget} className="space-y-1" />
          ) : (
            <GrowthFacts range={range} />
          )}
        </FactsCard>
        {supportsGrowth && (
          <>
            <SearchFacts path={path} />
            <GaFacts path={path} range={range} />
            <PaymentFacts path={path} range={range} />
          </>
        )}
      </div>
      {supportsGrowth ? (
        <TrafficGrowthTimeline
          initialRange={range}
          fixedGroup={path}
          onOpenPage={onPage}
          refreshKey={refresh}
          periodTarget={periodTarget}
          factsTarget={factsTarget}
          renderFacts={(data, range) => (
            <GrowthFacts data={data} range={range} />
          )}
        />
      ) : (
        <p className="text-muted-foreground text-sm">
          {m['admin.traffic.detail.untrackedPage']()}
        </p>
      )}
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
            basis={m['admin.traffic.detail.gaWindow']()}
          >
            <TrafficGa range={range} group={path} embedded />
          </DetailSection>
        </>
      )}
      <DetailSection
        title={m['admin.traffic.detail.crawlers']()}
        basis={m['admin.traffic.detail.crawlerWindow']()}
      >
        <div className="bg-card min-w-0 rounded-xl border px-3 py-2">
          <Observations
            key={JSON.stringify([range, refresh])}
            range={range}
            group={path}
            refresh={refresh}
          />
        </div>
      </DetailSection>
      {supportsGrowth && (
        <DetailSection
          title={m['admin.traffic.detail.payments']()}
          basis={m['admin.traffic.detail.paymentWindow']()}
        >
          <TrafficMoney range={range} path={path} />
        </DetailSection>
      )}
    </div>
  );
}
