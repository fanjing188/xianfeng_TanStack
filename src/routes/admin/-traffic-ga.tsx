import { useId, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';

import { ApiError, apiGet } from '@/lib/api-client';
import type { GaReport, GaSection } from '@/lib/traffic-ga';
import type { TrafficRange } from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';

import { count } from './-traffic-charts';
import { TrafficHistoryNotice, useTrafficHistory } from './-traffic-history';

const endpoint = '/api/admin/analytics/traffic/google/ga4';
const hint = 'text-muted-foreground text-sm';

type TableRow = { key: string; label: string; cells: ReactNode[] };

function GaTable<T>({
  title,
  columns,
  data,
  row,
  embedded,
}: {
  embedded?: boolean;
  title: string;
  columns: string[];
  data: GaSection<T>;
  row: (entry: T) => TableRow;
}) {
  if (embedded && data.status === 'empty') return null;
  if (!('rows' in data)) {
    return (
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <p className={hint}>
          {data.status === 'empty'
            ? m['admin.traffic.ga.empty']()
            : m['admin.traffic.ga.unavailable']()}
        </p>
      </div>
    );
  }
  return (
    <div className="min-w-0 space-y-2">
      <div
        className="max-w-full overflow-x-auto rounded-md border"
        role="region"
        aria-label={title}
        tabIndex={0}
      >
        <table className="w-full min-w-96 border-collapse text-left text-sm">
          <caption className="px-3 py-2 text-left font-medium">{title}</caption>
          <thead className="bg-muted/40 text-muted-foreground">
            <tr>
              {columns.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="px-3 py-2 font-medium last:text-right"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((entry) => {
              const { key, label, cells } = row(entry);
              return (
                <tr
                  key={key}
                  className="hover:bg-muted/40 h-11 border-t whitespace-nowrap"
                >
                  <th scope="row" className="px-3 py-1 font-normal">
                    {label}
                  </th>
                  {cells.map((cell, i) => (
                    <td
                      key={columns[i + 1]}
                      className="px-3 py-1 tabular-nums last:text-right"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data.status === 'partial' && (
        <p className={hint}>{m['admin.traffic.ga.partial']()}</p>
      )}
    </div>
  );
}

function GaSessionHistory() {
  const report = useTrafficHistory('ga4');
  const title = m['admin.traffic.shell.gaHistory']();
  if (report.status !== 'ok') {
    return <TrafficHistoryNotice title={title} status={report.status} />;
  }
  if (report.provider !== 'ga4') {
    return <TrafficHistoryNotice title={title} status="unavailable" />;
  }

  const { rows, partial } = report.history;
  // Use measured dates. The synchronized window can also have relative bounds
  // such as "90daysAgo"; those do not establish which dates returned data.
  const points = rows
    .map((row) => ({ ...row, timestamp: Date.parse(row.day) }))
    .sort((left, right) => left.timestamp - right.timestamp);
  const start = points[0];
  const end = points[points.length - 1];
  const halfDay = 12 * 60 * 60 * 1000;
  const dateLabel = (timestamp: number, short = false) =>
    new Date(timestamp).toISOString().slice(short ? 5 : 0, 10);
  const label = m['admin.traffic.ga.sessions']();
  const number = new Intl.NumberFormat(getLocale(), { notation: 'compact' });

  return (
    <figure className="min-w-0 space-y-2 rounded-lg border p-2 sm:p-4">
      <figcaption className="space-y-1">
        <h3 className="font-semibold">{title}</h3>
        <p className={hint}>
          {m['admin.traffic.shell.gaHistoryWindow']({
            count: count(points.length),
            start: start.day,
            end: end.day,
          })}
        </p>
        {partial && (
          <p className={hint}>{m['admin.traffic.shell.gaHistoryPartial']()}</p>
        )}
      </figcaption>
      <ChartContainer
        config={{ sessions: { label, color: 'var(--chart-2)' } }}
        className="h-44 w-full max-w-full min-w-0 sm:h-56"
      >
        <BarChart
          data={points}
          accessibilityLayer
          margin={{ top: 6, right: 8 }}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="timestamp"
            type="number"
            domain={[start.timestamp - halfDay, end.timestamp + halfDay]}
            interval="preserveStartEnd"
            minTickGap={35}
            tickFormatter={(timestamp: number) => dateLabel(timestamp, true)}
            tickLine={false}
          />
          <YAxis
            width={40}
            allowDecimals={false}
            tickFormatter={(value: number) => number.format(value)}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(value) => dateLabel(Number(value))}
              />
            }
          />
          <Bar
            dataKey="sessions"
            maxBarSize={20}
            fill="var(--color-sessions)"
            radius={[2, 2, 0, 0]}
          />
        </BarChart>
      </ChartContainer>
    </figure>
  );
}

function useTrafficGa(range: TrafficRange, group?: string) {
  return useQuery({
    queryKey: ['admin-traffic-ga', range, group],
    enabled: range !== 'today',
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ range });
      if (group !== undefined) params.set('group', group);
      return apiGet<GaReport>(`${endpoint}?${params}`, {
        signal,
        cache: 'no-store',
      });
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

export function TrafficGa({
  range,
  group,
  embedded = false,
}: {
  embedded?: boolean;
  range: TrafficRange;
  group?: string;
}) {
  const heading = useId();
  const query = useTrafficGa(range, group);
  if (range === 'today')
    return (
      <p className="text-muted-foreground text-sm">
        {m['admin.traffic.todayGa']()}
      </p>
    );
  const data = query.data;
  const errorStatus =
    query.error instanceof ApiError ? query.error.httpStatus : undefined;
  const value = (amount: number | null) =>
    amount === null ? (
      <abbr
        title={m['admin.traffic.ga.missingValue']()}
        className="no-underline"
      >
        —
      </abbr>
    ) : (
      count(amount)
    );

  return (
    <section
      aria-labelledby={heading}
      className={
        embedded
          ? 'min-w-0 space-y-2'
          : 'bg-card min-w-0 space-y-4 rounded-xl border p-4'
      }
    >
      <header className={embedded ? 'sr-only' : 'space-y-1'}>
        <h2 id={heading} className="text-base font-semibold">
          {m['admin.traffic.ga.title']()}
        </h2>
        <p className={hint}>{m['admin.traffic.ga.coverage']()}</p>
      </header>
      {range === '24h' && (
        <p className={hint}>{m['admin.traffic.ga.previousDay']()}</p>
      )}
      {group === undefined && <GaSessionHistory />}
      {query.isPending ? (
        <p role="status" className={hint}>
          {m['admin.traffic.ga.loading']()}
        </p>
      ) : query.isError ? (
        <p role="alert" className="text-destructive text-sm">
          {errorStatus === 403
            ? m['admin.traffic.ga.forbidden']()
            : errorStatus === 401
              ? m['admin.traffic.ga.unauthorized']()
              : m['admin.traffic.ga.error']()}
        </p>
      ) : data?.status === 'not_configured' ? (
        <p className={hint}>{m['admin.traffic.ga.notConfigured']()}</p>
      ) : data?.status === 'invalid_group' ? (
        <p className={hint}>{m['admin.traffic.ga.invalidGroup']()}</p>
      ) : data?.status !== 'ready' ? (
        <p className={hint}>{m['admin.traffic.ga.connectionUnavailable']()}</p>
      ) : (
        <>
          {embedded && data.sessions.status === 'empty' && (
            <p className={hint}>{m['admin.traffic.ga.empty']()}</p>
          )}
          <GaTable
            embedded={embedded}
            title={m['admin.traffic.ga.sources']()}
            data={data.sessions}
            columns={[
              m['admin.traffic.ga.source'](),
              m['admin.traffic.ga.medium'](),
              m['admin.traffic.ga.landing'](),
              m['admin.traffic.ga.sessions'](),
            ]}
            row={(entry) => ({
              key: JSON.stringify([entry.source, entry.medium, entry.landing]),
              label: entry.source,
              cells: [entry.medium, entry.landing, value(entry.sessions)],
            })}
          />
          {(!embedded || 'rows' in data.sessions) && (
            <p className={hint}>{m['admin.traffic.ga.sessionScope']()}</p>
          )}
        </>
      )}
    </section>
  );
}
