import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiGet } from '@/lib/api-client';
import type {
  PaymentAttributionReport,
  PaymentRevenue,
} from '@/lib/payment-attribution';
import type { TrafficRange } from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';

import { count } from './-traffic-charts';
import { trafficAccessStatus } from './-traffic-history';

const unavailable = '—';
const channelLabels = {
  paid: m['admin.traffic.money.channel_paid'],
  organic: m['admin.traffic.money.channel_organic'],
  social: m['admin.traffic.money.channel_social'],
  email: m['admin.traffic.money.channel_email'],
  affiliate: m['admin.traffic.money.channel_affiliate'],
  referral: m['admin.traffic.money.channel_referral'],
  other_utm: m['admin.traffic.money.channel_other_utm'],
  unattributed: m['admin.traffic.money.channel_unattributed'],
};
const cycleLabels = {
  'one-time': m['admin.traffic.money.cycle_one_time'],
  day: m['admin.traffic.money.cycle_day'],
  week: m['admin.traffic.money.cycle_week'],
  month: m['admin.traffic.money.cycle_month'],
  year: m['admin.traffic.money.cycle_year'],
  unknown: m['admin.traffic.money.cycle_unknown'],
};

export function paymentReportError(error: unknown) {
  const status = trafficAccessStatus(error);
  if (status === 'denied') return m['admin.traffic.money.forbidden']();
  if (status === 'signed_out') return m['admin.traffic.money.unauthorized']();
  return m['admin.traffic.money.error']();
}

export function useTrafficMoney(range: TrafficRange, path?: string) {
  return useQuery({
    queryKey:
      path === undefined
        ? ['admin-payment-attribution', range]
        : ['admin-payment-attribution', range, path],
    // The attribution endpoint enforces payments.read. Keep the page query's
    // data scoped to exact landing matches before it reaches the client cache.
    queryFn: async ({ signal }) => {
      const data = await apiGet<PaymentAttributionReport>(
        `/api/admin/analytics/report?${new URLSearchParams({ view: 'attribution', range })}`,
        { signal, cache: 'no-store' }
      );
      if (path === undefined) return data;
      const { from, to, byLanding } = data;
      return {
        from,
        to,
        byLanding: byLanding.filter((entry) => entry.path === path),
      };
    },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function formatPaymentAmount(
  locale: string,
  currency: string | null,
  amount: number | null,
  showCurrency = false
) {
  if (currency === null || amount === null) return unavailable;
  const digits =
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const format = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    ...(showCurrency && {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
    }),
  });
  return format.format(amount / 10 ** digits);
}

export function TrafficMoney({
  range,
  path,
}: {
  range: TrafficRange;
  path?: string;
}) {
  const titleId = useId();
  const report = useTrafficMoney(range, path);
  const data = report.data;
  const locale = getLocale();
  const minutes = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  });
  return (
    <section
      className={
        path
          ? 'bg-card min-w-0 space-y-1 rounded-xl border px-3 py-2'
          : 'bg-card min-w-0 space-y-5 rounded-xl border p-4'
      }
      aria-labelledby={titleId}
    >
      <div className={path ? 'sr-only' : 'space-y-1'}>
        <h2 className="text-base font-semibold" id={titleId}>
          {path
            ? m['admin.traffic.money.landing']()
            : m['admin.traffic.money.title']()}
        </h2>
      </div>
      {report.isPending ? (
        <p className="text-muted-foreground text-sm" role="status">
          {m['admin.traffic.money.loading']()}
        </p>
      ) : report.isError ? (
        <p className="text-destructive text-sm" role="alert">
          {paymentReportError(report.error)}
        </p>
      ) : !data ||
        ('totals' in data ? !data.totals.length : !data.byLanding.length) ? (
        <p className="text-muted-foreground text-sm">
          {path
            ? m['admin.traffic.detail.emptyPayments']()
            : m['admin.traffic.money.empty']()}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            {date.formatRange(new Date(data.from), new Date(data.to))} UTC
          </p>
          {'totals' in data && (
            <RevenueTable
              title={m['admin.traffic.shell.moneyTotals']()}
              rows={data.totals.map((row) => ({ row, labels: [] }))}
            />
          )}

          <RevenueTable
            compact={Boolean(path)}
            title={m['admin.traffic.money.landing']()}
            columns={path ? [] : [m['admin.traffic.money.landing_path']()]}
            rows={data.byLanding.map((row) => ({
              row,
              labels: path
                ? []
                : [row.path ?? m['admin.traffic.money.landing_unknown']()],
            }))}
          />
          {'totals' in data && (
            <RevenueTable
              title={m['admin.traffic.money.channel']()}
              columns={[
                m['admin.traffic.money.channel_name'](),
                m['admin.traffic.money.utm_source'](),
                m['admin.traffic.money.utm_medium'](),
                m['admin.traffic.money.evidence_label'](),
              ]}
              rows={data.byChannel.map((row) => ({
                row,
                labels: [
                  channelLabels[row.channel](),
                  row.utmSource ?? unavailable,
                  row.utmMedium ?? unavailable,
                  row.evidence === 'landing'
                    ? m['admin.traffic.money.evidence_landing']()
                    : row.evidence === 'signup'
                      ? m['admin.traffic.money.evidence_signup']()
                      : unavailable,
                ],
              }))}
            />
          )}
          {'totals' in data && (
            <RevenueTable
              title={m['admin.traffic.shell.moneyCycle']()}
              columns={[
                m['admin.traffic.money.cycle_name'](),
                m['admin.traffic.money.renewals'](),
                m['admin.traffic.money.mean_latency'](),
                m['admin.traffic.money.latency_samples'](),
              ]}
              rows={data.byCycle.map((row) => ({
                row,
                labels: [
                  cycleLabels[row.cycle](),
                  count(row.renewals),
                  row.meanCheckoutToPaidMs === null
                    ? unavailable
                    : m['admin.traffic.money.minutes']({
                        value: minutes.format(
                          row.meanCheckoutToPaidMs / 60_000
                        ),
                      }),
                  count(row.checkoutSamples),
                ],
              }))}
            />
          )}
        </>
      )}
    </section>
  );
}

function RevenueTable({
  title,
  compact = false,
  columns = [],
  rows,
}: {
  title: string;
  compact?: boolean;
  columns?: string[];
  rows: { row: PaymentRevenue; labels: string[] }[];
}) {
  const locale = getLocale();
  const labels = [
    ...columns,
    m['admin.traffic.money.currency'](),
    m['admin.traffic.money.paid_orders'](),
    m['admin.traffic.money.refund_orders'](),
    m['admin.traffic.money.gross'](),
    m['admin.traffic.money.refunded'](),
    m['admin.traffic.money.net'](),
  ];
  return (
    <div
      className="max-w-full overflow-x-auto"
      tabIndex={0}
      role="region"
      aria-label={title}
    >
      <table
        className={
          compact
            ? 'w-full text-xs sm:text-sm [&_td]:px-1 [&_th]:px-1'
            : 'w-full text-sm'
        }
      >
        <caption className={compact ? 'sr-only' : 'caption-top p-2 text-left'}>
          <span className="font-semibold">{title}</span>
        </caption>
        <thead className="bg-muted/50 border-y">
          <tr>
            {labels.map((label, index) => (
              <th
                scope="col"
                key={label}
                className={`px-2 py-2 font-medium whitespace-nowrap ${index > columns.length ? 'text-right' : 'text-left'}`}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row, labels: prefix }, index) => {
            const values = [
              ...prefix,
              row.currency?.toUpperCase() ?? unavailable,
              count(row.paidOrders),
              count(row.refundOrders),
              formatPaymentAmount(locale, row.currency, row.gross),
              formatPaymentAmount(locale, row.currency, row.refunded),
              formatPaymentAmount(locale, row.currency, row.net),
            ];
            return (
              <tr key={index} className="border-b last:border-0">
                <th scope="row" className="px-2 py-2 text-left font-normal">
                  {values[0]}
                </th>
                {values.slice(1).map((value, i) => (
                  <td
                    key={i}
                    className={`px-2 py-2 ${i >= columns.length ? 'text-right whitespace-nowrap tabular-nums' : 'text-left'}`}
                  >
                    {value}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
