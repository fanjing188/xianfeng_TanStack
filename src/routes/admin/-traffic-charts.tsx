import type { CSSProperties, ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';

import { crawlerGroups } from '@/lib/crawler-report';
import type {
  TrafficClass,
  TrafficOverviewResponse,
} from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

import { SourceName } from './-traffic-source';

export const classLabels: Record<TrafficClass, () => string> = {
  human_engaged: m['admin.traffic.class.human_engaged'],
  human_passive: m['admin.traffic.class.human_passive'],
  bot_search: m['admin.traffic.class.bot_search'],
  bot_ai: m['admin.traffic.class.bot_ai'],
  bot_preview: m['admin.traffic.class.bot_preview'],
  bot_automated: m['admin.traffic.class.bot_automated'],
  suspected_bot: m['admin.traffic.class.suspected_bot'],
};

const chartSeries = [
  ['humanEngaged', 'human_engaged', 'oklch(61% .16 156)', 'oklch(75% .16 156)'],
  ['humanPassive', 'human_passive', 'oklch(67% .13 190)', 'oklch(78% .13 190)'],
  ['botSearch', 'bot_search', 'oklch(54% .18 253)', 'oklch(72% .17 253)'],
  ['botAi', 'bot_ai', 'oklch(55% .20 298)', 'oklch(73% .17 298)'],
  ['botPreview', 'bot_preview', 'oklch(62% .20 342)', 'oklch(76% .17 342)'],
  ['botAutomated', 'bot_automated', 'oklch(56% .21 28)', 'oklch(72% .18 28)'],
  ['suspectedBot', 'suspected_bot', 'oklch(72% .17 77)', 'oklch(82% .15 77)'],
] as const;

export const emptyValue = '—';

export function count(value: number) {
  return value.toLocaleString(getLocale());
}

export function percent(value: number | null) {
  return value === null
    ? emptyValue
    : value.toLocaleString(getLocale(), {
        style: 'percent',
        maximumFractionDigits: 1,
      });
}

export function ratio(numerator: number, denominator: number) {
  return percent(denominator ? numerator / denominator : null);
}

export function trafficDate(value: string, showTime = true) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value || emptyValue;
  return new Intl.DateTimeFormat(getLocale(), {
    month: 'short',
    day: 'numeric',
    ...(showTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    timeZone: 'UTC',
  }).format(date);
}

export function EmptyTraffic() {
  return (
    <p className="text-muted-foreground py-6 text-center text-sm">
      {m['admin.traffic.empty']()}
    </p>
  );
}

export function TrafficTable({
  embedded = false,
  title,
  columns,
  rows,
}: {
  title: string;
  columns: string[];
  embedded?: boolean;
  rows: Array<{ key: string; cells: ReactNode[] }>;
}) {
  return (
    <Card className={embedded ? 'contents' : 'min-w-0'} size="sm">
      {!embedded && (
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
      )}
      <CardContent className={embedded ? 'contents' : 'min-w-0'}>
        {rows.length ? (
          <Table aria-label={title} role="table" className="block sm:table">
            <TableHeader
              role="rowgroup"
              className="sr-only sm:not-sr-only sm:table-header-group"
            >
              <TableRow role="row">
                {columns.map((column) => (
                  <TableHead key={column} role="columnheader" scope="col">
                    {column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody role="rowgroup" className="block sm:table-row-group">
              {rows.map(({ key, cells }) => (
                <TableRow
                  key={key}
                  role="row"
                  className="grid gap-2 py-3 sm:table-row sm:py-0"
                >
                  {cells.map((cell, index) => (
                    <TableCell
                      key={columns[index]}
                      role="cell"
                      className="grid grid-cols-[2fr_3fr] items-start gap-2 px-0 py-0 whitespace-normal tabular-nums sm:table-cell sm:px-3 sm:py-3 sm:whitespace-nowrap"
                    >
                      <span
                        aria-hidden="true"
                        className="text-muted-foreground min-w-0 text-xs wrap-anywhere sm:hidden"
                      >
                        {columns[index]}
                      </span>
                      <div className="min-w-0 wrap-anywhere">
                        {typeof cell === 'number' ? count(cell) : cell}
                      </div>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyTraffic />
        )}
      </CardContent>
    </Card>
  );
}

const reasonLabels: Record<string, () => string> = {
  scanner_path: m['admin.traffic.reason.scanner_path'],
  spoofed_search_bot: m['admin.traffic.reason.spoofed_search_bot'],
  known_bot_ua: m['admin.traffic.reason.known_bot_ua'],
  automated_ua: m['admin.traffic.reason.automated_ua'],
  verified_edge_bot: m['admin.traffic.reason.verified_edge_bot'],
  missing_user_agent: m['admin.traffic.reason.missing_user_agent'],
  missing_accept_language: m['admin.traffic.reason.missing_accept_language'],
  missing_sec_fetch: m['admin.traffic.reason.missing_sec_fetch'],
  missing_sec_ch_ua: m['admin.traffic.reason.missing_sec_ch_ua'],
  dc_asn: m['admin.traffic.reason.dc_asn'],
  awaiting_js_beacon: m['admin.traffic.reason.awaiting_js_beacon'],
  headless: m['admin.traffic.reason.headless'],
  rapid_interaction: m['admin.traffic.reason.rapid_interaction'],
  js_interaction: m['admin.traffic.reason.js_interaction'],
  js_visible: m['admin.traffic.reason.js_visible'],
  human_verified: m['admin.traffic.reason.human_verified'],
  high_frequency: m['admin.traffic.reason.high_frequency'],
};

export function ReasonBadges({ reasons }: { reasons: string[] }) {
  return reasons.length ? (
    <div className="flex max-w-xs flex-wrap gap-1">
      {reasons.map((reason) => (
        <Badge
          variant="outline"
          key={reason}
          className="h-auto max-w-full py-0.5 leading-snug wrap-anywhere whitespace-normal"
        >
          {Object.hasOwn(reasonLabels, reason)
            ? reasonLabels[reason]()
            : m['admin.traffic.reason.other']({ code: reason })}
        </Badge>
      ))}
    </div>
  ) : (
    emptyValue
  );
}

function Trend({ data }: { data: TrafficOverviewResponse }) {
  const hasRequests = data.series.some((point) =>
    chartSeries.some(([key]) => point[key] > 0)
  );
  const config: ChartConfig = Object.fromEntries(
    chartSeries.map(([key, trafficClass, light, dark]) => [
      key,
      { label: classLabels[trafficClass](), theme: { light, dark } },
    ])
  );
  const label = (bucket: string) => trafficDate(bucket, data.range === '24h');
  return (
    <Card className="min-w-0" size="sm">
      <CardHeader>
        <CardTitle>{m['admin.traffic.trend']()}</CardTitle>
      </CardHeader>
      <CardContent className="min-w-0 space-y-3">
        {hasRequests ? (
          <>
            <ChartContainer
              config={config}
              className="aspect-auto h-52 w-full sm:h-64"
              aria-label={m['admin.traffic.trend']()}
            >
              <BarChart
                data={data.series}
                accessibilityLayer
                margin={{ left: 0, right: 8 }}
              >
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="bucket"
                  tickFormatter={label}
                  minTickGap={22}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  width={38}
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(value) =>
                        typeof value === 'string' ? label(value) : value
                      }
                    />
                  }
                />
                {chartSeries.map(([key]) => (
                  <Bar
                    key={key}
                    dataKey={key}
                    stackId="requests"
                    fill={`var(--color-${key})`}
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            </ChartContainer>
            <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-2 text-xs">
              {chartSeries.map(([key, trafficClass, light, dark]) => (
                <li key={key} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-sm bg-(--traffic-dot) dark:bg-(--traffic-dark-dot)"
                    style={
                      {
                        '--traffic-dot': light,
                        '--traffic-dark-dot': dark,
                      } as CSSProperties
                    }
                  />
                  {classLabels[trafficClass]()}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <EmptyTraffic />
        )}
      </CardContent>
    </Card>
  );
}

export const deviceLabels: Record<string, () => string> = {
  desktop: m['admin.traffic.device.desktop'],
  mobile: m['admin.traffic.device.mobile'],
  tablet: m['admin.traffic.device.tablet'],
  bot: m['admin.traffic.device.bot'],
  unknown: m['admin.traffic.device.unknown'],
};

export function OverviewPanel({
  data,
  hideTrend,
  choose,
}: {
  data: TrafficOverviewResponse;
  hideTrend: boolean;
  choose: (path: string) => void;
}) {
  const requests = m['admin.traffic.requests']();
  const humans = m['admin.traffic.humans']();
  const engaged = m['admin.traffic.engaged']();
  const bots = m['admin.traffic.bots']();
  return (
    <div className="space-y-4">
      {!hideTrend && <Trend data={data} />}
      <div
        data-traffic-breakdowns
        className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2 xl:[&_td]:px-2 xl:[&_td]:whitespace-normal xl:[&_th]:px-2 xl:[&_th]:whitespace-normal [&>*]:min-w-0"
      >
        <TrafficTable
          title={m['admin.traffic.top_pages']()}
          columns={[
            m['admin.traffic.landing'](),
            requests,
            humans,
            engaged,
            bots,
          ]}
          rows={data.topPages.map((row) => ({
            key: row.pathGroup,
            cells: [
              crawlerGroups.includes(row.pathGroup) ? (
                <button
                  type="button"
                  className="text-primary cursor-pointer text-left wrap-anywhere whitespace-normal hover:underline"
                  onClick={() => choose(row.pathGroup)}
                >
                  {row.pathGroup}
                </button>
              ) : (
                row.pathGroup || emptyValue
              ),
              row.requests,
              row.humanTotal,
              row.humanEngaged,
              Math.max(0, row.requests - row.humanTotal),
            ],
          }))}
        />

        <TrafficTable
          title={m['admin.traffic.sources']()}
          columns={[m['admin.traffic.source'](), humans, engaged, bots]}
          rows={data.topSources.map((row) => ({
            key: row.sourceHost,
            cells: [
              <SourceName host={row.sourceHost} />,
              row.humanTotal,
              row.humanEngaged,
              row.botTotal,
            ],
          }))}
        />
        <TrafficTable
          title={m['admin.traffic.countries']()}
          columns={[m['admin.traffic.country'](), humans, bots, requests]}
          rows={data.topCountries.map((row) => ({
            key: row.country,
            cells: [
              row.country || emptyValue,
              row.humanTotal,
              row.botTotal,
              row.requests,
            ],
          }))}
        />
        <TrafficTable
          title={m['admin.traffic.devices']()}
          columns={[m['admin.traffic.device'](), humans, bots]}
          rows={data.devices.map((row) => ({
            key: row.deviceType,
            cells: [
              Object.hasOwn(deviceLabels, row.deviceType)
                ? deviceLabels[row.deviceType]()
                : row.deviceType || emptyValue,
              row.humanTotal,
              row.botTotal,
            ],
          }))}
        />
      </div>
    </div>
  );
}
