import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { capabilities } from '@/product/capabilities';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Dot,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
  type DotProps,
} from 'recharts';

import { apiGet } from '@/lib/api-client';
import { channelKeys, sourceInfo } from '@/lib/traffic-channels';
import {
  growthGranularity,
  type DailyPaymentsReport,
  type GrowthGranularity,
  type GrowthMarker,
  type GrowthRange,
  type GrowthSeriesPoint,
  type GrowthSourceRow,
  type TrafficGrowthResponse,
} from '@/lib/traffic-growth';
import type { TrafficHistoryReport } from '@/lib/traffic-history';
import type { TrafficOverviewResponse } from '@/lib/traffic-types';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';

import {
  count,
  emptyValue,
  ratio,
  TrafficChange,
  trafficDate,
  TrafficTable,
} from './-traffic-charts';
import { DirectorySearch, DirectorySort } from './-traffic-directory';
import { trafficAccessMessage } from './-traffic-history';
import { paymentReportError } from './-traffic-money';
import { PublicPageLink, ScopeSelect } from './-traffic-pages';
import {
  channelLabels,
  sourceDisplayName,
  SourceName,
} from './-traffic-source';
import { toolbarSelect, TrafficPeriod } from './-traffic-toolbar';

type GrowthScope = {
  range: GrowthRange;
  granularity: GrowthGranularity;
  group: string;
};
type Metric =
  | 'humanTotal'
  | 'humanEngaged'
  | 'humanVisitors'
  | 'crawlers'
  | 'requests';
type Breakdown = 'total' | 'sources' | 'channels' | 'types' | 'pages';
type Mode = 'stack' | 'line';
type Track = 'conversions' | 'crawlers' | 'gsc' | 'payments';
type Series = { id: string; label: string };
type SeriesValue = {
  label: string;
  value: (point: GrowthSeriesPoint) => number | null;
};
type ChartPoint = { bucket: string } & Record<string, string | number | null>;

const overviewEndpoint = '/api/admin/analytics/traffic/overview';
const metricLabels = {
  humanTotal: m['admin.traffic.growth.humans'],
  humanEngaged: m['admin.traffic.growth.engaged'],
  humanVisitors: m['admin.traffic.growth.visitors'],
  crawlers: m['admin.traffic.growth.crawlers'],
  requests: m['admin.traffic.growth.requests'],
};
const breakdownLabels = {
  total: m['admin.traffic.totalTrend'],
  sources: m['admin.traffic.growth.topSources'],
  channels: m['admin.traffic.reports.channel'],
  types: m['admin.traffic.reports.type'],
  pages: m['admin.traffic.growth.topPages'],
};
const trackLabels = {
  conversions: m['admin.traffic.growth.conversions'],
  crawlers: m['admin.traffic.growth.crawlerTrack'],
  gsc: m['admin.traffic.growth.gsc'],
  payments: m['admin.traffic.growth.payments'],
};
const selectClass = toolbarSelect;
// Keep the primary metric blue. Extra series use a restrained blue and slate scale.
const chartColors = [
  'oklch(58% .16 250)',
  'oklch(60% .035 250)',
  'oklch(75% .1 225)',
  'oklch(45% .09 255)',
  'oklch(78% .035 250)',
  'oklch(56% .08 210)',
  'oklch(69% .12 260)',
  'oklch(45% .02 245)',
];

function crawlerSeries(): SeriesValue[] {
  return [
    {
      label: m['admin.traffic.class.bot_search'](),
      value: (point) => point.botSearch,
    },
    { label: m['admin.traffic.class.bot_ai'](), value: (point) => point.botAi },
  ];
}

function markerName(marker: GrowthMarker) {
  return `${
    marker.kind === 'release'
      ? m['admin.traffic.growth.release']()
      : m['admin.traffic.growth.indexRequest']()
  } · ${marker.label} · ${marker.path}`;
}

function scopeParams(view: string, { range, granularity, group }: GrowthScope) {
  const params = new URLSearchParams({ view, range, granularity });
  if (group) params.set('group', group);
  return params;
}

function growthQuery(scope: GrowthScope, refreshKey: number, bucket?: string) {
  const params = scopeParams('growth', scope);
  if (bucket) params.set('bucket', bucket);
  return {
    queryKey: ['admin-traffic-growth', params.toString(), refreshKey],
    retry: false,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      apiGet<TrafficGrowthResponse>(`${overviewEndpoint}?${params}`, {
        signal,
      }),
  };
}

function observedValue(
  record: Record<string, number> | undefined,
  key: string
) {
  return record && Object.hasOwn(record, key) ? record[key] : null;
}

function breakdownSeries(
  data: TrafficGrowthResponse,
  metric: Metric,
  breakdown: Breakdown
): SeriesValue[] {
  const bots = crawlerSeries();
  if (metric === 'crawlers') return bots;
  if (
    breakdown === 'total' ||
    (metric !== 'humanTotal' && metric !== 'requests')
  ) {
    return [{ label: metricLabels[metric](), value: (point) => point[metric] }];
  }
  const requestCounts: SeriesValue[] = [
    {
      label: m['admin.traffic.growth.engaged'](),
      value: (point) => point.humanEngaged,
    },
    {
      label: m['admin.traffic.class.human_passive'](),
      value: (point) => point.humanPassive,
    },
  ];
  if (breakdown === 'types') {
    if (metric === 'requests')
      requestCounts.push(...bots, {
        label: m['admin.traffic.growth.otherBots'](),
        value: (point) => point.botOther,
      });
    return requestCounts;
  }

  const sources = data.topSources.slice(0, 5);
  const sourceNames = sources.map(sourceDisplayName);
  const sourceSeries = sources.map((host, index) => ({
    label:
      sourceNames.indexOf(sourceNames[index]) ===
      sourceNames.lastIndexOf(sourceNames[index])
        ? sourceNames[index]
        : host,
    value: (point: GrowthSeriesPoint) => observedValue(point.bySource, host),
  }));
  const grouped = {
    sources: sourceSeries,
    channels: channelKeys.map((channel) => ({
      label: channelLabels[channel](),
      value: (point: GrowthSeriesPoint) =>
        observedValue(point.byChannel, channel),
    })),
    pages: data.topPages.slice(0, 5).map((path) => ({
      label: path,
      value: (point: GrowthSeriesPoint) => observedValue(point.byPage, path),
    })),
  }[breakdown];
  if (grouped.length === 0) {
    return [{ label: metricLabels[metric](), value: (point) => point[metric] }];
  }

  // The source, channel and page maps describe human requests. Keep other
  // requests separate so the plotted series partition the selected total.
  const otherHumans = (point: GrowthSeriesPoint) => {
    const remainder =
      point.humanTotal -
      grouped.reduce((sum, entry) => sum + (entry.value(point) ?? 0), 0);
    return remainder > 0 ? remainder : null;
  };
  const result = [...grouped];
  if (data.series.some((point) => otherHumans(point) !== null)) {
    result.push({
      label: m['admin.traffic.growth.remainingHumans'](),
      value: otherHumans,
    });
  }
  if (metric === 'requests')
    result.push({
      label: m['admin.traffic.growth.nonHuman'](),
      value: (point) => point.requests - point.humanTotal,
    });
  return result;
}

function bucketGrid(
  data: TrafficGrowthResponse,
  granularity = data.granularity
) {
  const duration = granularity === 'hour' ? 3_600_000 : 86_400_000;
  const start = Math.floor(Date.parse(data.since) / duration) * duration;
  const end = Date.parse(data.until);
  const buckets: string[] = [];
  for (let at = start; at < end; at += duration) {
    const utc = new Date(at).toISOString();
    buckets.push(granularity === 'hour' ? utc : utc.slice(0, 10));
  }
  return buckets;
}

function plotValues(
  buckets: string[],
  points: GrowthSeriesPoint[],
  values: SeriesValue[]
) {
  const byBucket = new Map(points.map((point) => [point.bucket, point]));
  return buckets.map((bucket): ChartPoint => {
    const point = byBucket.get(bucket);
    const record: ChartPoint = { bucket };
    values.forEach((entry, index) => {
      record[`series${index}`] = point ? entry.value(point) : null;
    });
    return record;
  });
}

function TrafficPlot({
  title,
  points,
  series,
  mode = 'line',
  selected,
  onSelect,
  markers = [],
  hourly,
  comparisonLine = false,
  main = false,
  compact = false,
}: {
  title: string;
  points: ChartPoint[];
  series: string[];
  mode?: Mode;
  selected?: string | null;
  onSelect?: (bucket: string) => void;
  markers?: GrowthMarker[];
  hourly: boolean;
  comparisonLine?: boolean;
  main?: boolean;
  compact?: boolean;
}) {
  const [focused, setFocused] = useState<string[]>([]);
  const entries: Series[] = series.map((label, index) => ({
    id: `series${index}`,
    label,
  }));
  const visible = entries.filter(
    (entry) => !focused.length || focused.includes(entry.id)
  );
  // ChartContainer generates CSS from these keys. Only local IDs and colors
  // reach that CSS; reported hostnames and paths are React text labels.
  const config: ChartConfig = Object.fromEntries(
    entries.map(({ id, label }, index) => [
      id,
      { label, color: chartColors[index % chartColors.length] },
    ])
  );
  const Chart = mode === 'stack' ? BarChart : LineChart;
  const label = (bucket: string) => trafficDate(bucket, hourly);
  const sameUtcDay =
    hourly &&
    points.length > 0 &&
    points[0].bucket.slice(0, 10) ===
      points[points.length - 1].bucket.slice(0, 10);
  const markerBuckets = [...new Set(markers.map((marker) => marker.bucket))];
  const eventsTitle = m['admin.traffic.growth.events']({
    count: markers.length,
  });
  const events = (
    <ul className="divide-y">
      {markers.map((marker, index) => (
        <li key={index} className="py-2 wrap-anywhere">
          {trafficDate(marker.at)} · {markerName(marker)}
        </li>
      ))}
    </ul>
  );
  const hasPoints = points.some((point) =>
    entries.some(({ id }) => point[id] !== null)
  );
  const observed = points.filter((point) =>
    comparisonLine
      ? point.series0 !== null
      : visible.some(({ id }) => point[id] !== null)
  );
  const drill = (bucket: unknown) => {
    if (
      typeof bucket === 'string' &&
      observed.some((point) => point.bucket === bucket)
    ) {
      onSelect?.(selected === bucket ? '' : bucket);
    }
  };
  const drawDot = (
    point: Pick<DotProps, 'cx' | 'cy' | 'fill' | 'stroke'> & {
      payload?: ChartPoint;
    },
    radius: number
  ) => (
    <Dot
      cx={point.cx}
      cy={point.cy}
      r={radius}
      fill="var(--card)"
      stroke={
        point.stroke ??
        (typeof point.fill === 'string' ? point.fill : undefined)
      }
      strokeWidth={2}
      className={onSelect ? 'cursor-pointer' : undefined}
      onClick={onSelect ? () => drill(point.payload?.bucket) : undefined}
    />
  );

  return (
    <div className="min-w-0 space-y-2">
      {hasPoints || markers.length > 0 ? (
        <>
          <ChartContainer
            aria-label={title}
            data-growth-plot={main ? 'main' : 'track'}
            config={config}
            className={`aspect-auto w-full min-w-0 ${compact ? 'h-44 sm:h-56' : main ? 'h-56 sm:h-72' : 'h-32'}`}
          >
            <Chart
              data={points}
              accessibilityLayer
              margin={{ left: 0, right: 20, top: 10, bottom: 4 }}
            >
              <CartesianGrid vertical={false} strokeDasharray="3 5" />
              <XAxis
                dataKey="bucket"
                scale="band"
                tickFormatter={
                  sameUtcDay ? (bucket: string) => bucket.slice(11, 16) : label
                }
                interval="preserveStartEnd"
                minTickGap={hourly ? 24 : 18}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                width={38}
                tickCount={5}
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(bucket) =>
                      typeof bucket === 'string' ? (
                        <>
                          {label(bucket)}
                          {markers
                            .filter((marker) => marker.bucket === bucket)
                            .map((marker, index) => (
                              <div
                                key={index}
                                className="max-w-48 wrap-anywhere whitespace-normal"
                              >
                                {markerName(marker)}
                              </div>
                            ))}
                        </>
                      ) : (
                        bucket
                      )
                    }
                  />
                }
              />
              {visible.map(({ id }) =>
                mode === 'stack' ? (
                  <Bar
                    key={id}
                    dataKey={id}
                    fill={`var(--color-${id})`}
                    stackId="growth"
                    maxBarSize={56}
                    isAnimationActive={false}
                    className={onSelect ? 'cursor-pointer' : undefined}
                    onClick={
                      onSelect
                        ? (item) => drill(item.payload?.bucket)
                        : undefined
                    }
                  />
                ) : (
                  <Line
                    key={id}
                    dataKey={id}
                    stroke={`var(--color-${id})`}
                    strokeWidth={
                      comparisonLine && id === 'series1' ? 1.75 : 2.5
                    }
                    strokeDasharray={
                      comparisonLine && id === 'series1' ? '5 4' : undefined
                    }
                    dot={
                      observed.length <= 31
                        ? (point) => drawDot(point, 3)
                        : false
                    }
                    activeDot={(point) => drawDot(point, 5)}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                )
              )}
              {markerBuckets.map((bucket) => (
                <ReferenceLine
                  key={bucket}
                  x={bucket}
                  pointerEvents="none"
                  stroke="var(--muted-foreground)"
                  strokeOpacity={0.32}
                  strokeDasharray="3 4"
                />
              ))}
              {selected && (
                <ReferenceLine
                  x={selected}
                  pointerEvents="none"
                  stroke="var(--foreground)"
                  strokeWidth={2}
                />
              )}
            </Chart>
          </ChartContainer>
          {series.length > 1 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {entries.map(({ id, label: name }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={!focused.length || focused.includes(id)}
                  className="aria-[pressed=false]:text-muted-foreground inline-flex min-h-8 max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded px-1 text-left text-xs wrap-anywhere aria-[pressed=false]:line-through"
                  onClick={() =>
                    setFocused((current) => {
                      const active = current.length
                        ? current
                        : entries.map((entry) => entry.id);
                      const next = active.includes(id)
                        ? active.filter((key) => key !== id)
                        : [...active, id];
                      return next.length === entries.length ? [] : next;
                    })
                  }
                >
                  <span
                    aria-hidden="true"
                    className={
                      mode === 'line'
                        ? 'w-5 border-t-2'
                        : 'size-2.5 shrink-0 rounded-sm'
                    }
                    style={
                      mode === 'line'
                        ? {
                            borderColor: config[id].color,
                            borderStyle:
                              comparisonLine && id === 'series1'
                                ? 'dashed'
                                : 'solid',
                          }
                        : { backgroundColor: config[id].color }
                    }
                  />
                  {name}
                </button>
              ))}
              {focused.length > 0 && (
                <button
                  className="text-primary min-h-8 cursor-pointer text-xs hover:underline"
                  type="button"
                  onClick={() => setFocused([])}
                >
                  {m['admin.traffic.growth.showAll']()}
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <GrowthMessage>{m['admin.traffic.growth.empty']()}</GrowthMessage>
      )}
      {markers.length > 0 && (
        <details className="text-muted-foreground text-xs">
          <summary className="cursor-pointer">{eventsTitle}</summary>
          {events}
        </details>
      )}
    </div>
  );
}

function GrowthMessage({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <p
      className={`${error ? 'text-destructive' : 'text-muted-foreground'} py-3 text-sm`}
      role={error ? 'alert' : 'status'}
    >
      {children}
    </p>
  );
}

function TrackPanel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-1 border-t pt-3" aria-label={title}>
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

function PaymentTrack({
  scope,
  buckets,
  refreshKey,
}: {
  scope: GrowthScope;
  buckets: string[];
  refreshKey: number;
}) {
  const params = scopeParams('daily_payments', scope);
  const query = useQuery({
    queryKey: ['admin-traffic-growth-payments', params.toString(), refreshKey],
    queryFn: ({ signal }) =>
      apiGet<DailyPaymentsReport>(`/api/admin/analytics/report?${params}`, {
        signal,
        cache: 'no-store',
      }),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const paidOrders = new Map(
    query.data?.points.map((point) => [point.bucket, point.paidOrders])
  );
  const title = trackLabels.payments();
  return (
    <TrackPanel title={title}>
      {query.isPending ? (
        <GrowthMessage>{m['admin.traffic.money.loading']()}</GrowthMessage>
      ) : query.isError ? (
        <GrowthMessage error>{paymentReportError(query.error)}</GrowthMessage>
      ) : (
        <TrafficPlot
          title={title}
          points={buckets.map((bucket) => ({
            bucket,
            series0: paidOrders.get(bucket) ?? null,
          }))}
          series={[title]}
          hourly={scope.granularity === 'hour'}
          mode="stack"
        />
      )}
    </TrackPanel>
  );
}

function GscTrack({
  data,
  refreshKey,
}: {
  data: TrafficGrowthResponse;
  refreshKey: number;
}) {
  const query = useQuery({
    queryKey: ['traffic-search-console', 'growth-history', refreshKey],
    queryFn: ({ signal }) =>
      apiGet<TrafficHistoryReport>(
        `/api/admin/analytics/traffic/google/history?provider=gsc`,
        { signal }
      ),
    retry: false,
  });
  const report = query.data;
  const title = trackLabels.gsc();
  const days = bucketGrid(data, 'day');
  const reportRows =
    report?.status === 'ok' && report.provider === 'gsc'
      ? report.history.rows
      : [];
  const byDay = new Map(reportRows.map((row) => [row.day, row]));
  return (
    <TrackPanel title={title}>
      <p className="text-muted-foreground text-xs">
        {m['admin.traffic.growth.gscTimezone']()}
      </p>
      {query.isPending ? (
        <GrowthMessage>{m['admin.traffic.search.loading']()}</GrowthMessage>
      ) : query.isError || report?.status === 'unavailable' ? (
        <GrowthMessage error>
          {trafficAccessMessage(query.error) ??
            m['admin.traffic.search.unavailable']()}
        </GrowthMessage>
      ) : report?.status === 'not_configured' ? (
        <GrowthMessage>
          {m['admin.traffic.growth.gscNotConfigured']()}
        </GrowthMessage>
      ) : (
        <TrafficPlot
          title={title}
          points={days.map((bucket) => ({
            bucket,
            series0: byDay.get(bucket)?.clicks ?? null,
            series1: byDay.get(bucket)?.impressions ?? null,
          }))}
          series={[
            m['admin.traffic.search.clicks'](),
            m['admin.traffic.search.impressions'](),
          ]}
          hourly={false}
        />
      )}
    </TrackPanel>
  );
}

function signed(value: number, style: 'decimal' | 'percent') {
  return new Intl.NumberFormat(getLocale(), {
    style,
    signDisplay: 'exceptZero',
    maximumFractionDigits: style === 'percent' ? 1 : 0,
  }).format(value);
}

function changeLabel(row: GrowthSourceRow) {
  if (row.deltaHuman === null) return emptyValue;
  const change = signed(row.deltaHuman, 'decimal');
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      <span>{change}</span>
      {row.deltaRate !== null && (
        <TrafficChange
          value={row.deltaRate}
          text={signed(row.deltaRate, 'percent')}
        />
      )}
    </span>
  );
}

type Sort = 'delta' | 'humans' | 'engagement' | 'requests';
const sortLabels = {
  delta: m['admin.traffic.growth.change'],
  humans: m['admin.traffic.growth.currentHumans'],
  engagement: m['admin.traffic.growth.engagementRate'],
  requests: m['admin.traffic.growth.requests'],
};

function valueOf(row: GrowthSourceRow, sort: Sort) {
  switch (sort) {
    case 'delta':
      return row.deltaHuman;
    case 'humans':
      return row.humanTotal;
    case 'engagement':
      return row.humanTotal ? row.humanEngaged / row.humanTotal : null;
    case 'requests':
      return row.requests;
  }
}

function SourceTable({
  data,
  onOpenPage,
}: {
  data: TrafficGrowthResponse;
  onOpenPage?: (path: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState('');
  const [sort, setSort] = useState<Sort>();
  const sitewide = !data.group;
  const sources = data.sources.filter(
    (row) =>
      row.humanTotal > 0 ||
      (row.previousHumanTotal ?? 0) > 0 ||
      (sitewide && (row.signups ?? 0) > 0)
  );
  const channels = channelKeys.filter((key) =>
    sources.some((row) => row.channel === key)
  );
  const activeChannel = channels.find((key) => key === channel);
  const order =
    sort === 'delta' && !data.hasPreviousData
      ? 'humans'
      : (sort ?? (data.hasPreviousData ? 'delta' : 'humans'));
  const term = search.trim().toLowerCase();
  const matching = sources
    .filter(
      (row) =>
        (!activeChannel || row.channel === activeChannel) &&
        (row.sourceHost.toLowerCase().includes(term) ||
          sourceInfo(row.sourceHost).label.toLowerCase().includes(term) ||
          sourceDisplayName(row.sourceHost).toLowerCase().includes(term))
    )
    .sort((a, b) => {
      const first = valueOf(a, order);
      const second = valueOf(b, order);
      if (first === null || second === null) {
        if (first !== second) return first === null ? 1 : -1;
      } else if (first !== second) {
        return second - first;
      }
      return (
        b.humanTotal - a.humanTotal || a.sourceHost.localeCompare(b.sourceHost)
      );
    });
  const columns = [
    m['admin.traffic.reports.host'](),
    m['admin.traffic.growth.currentHumans'](),
    ...(data.hasPreviousData ? [m['admin.traffic.growth.change']()] : []),
    m['admin.traffic.growth.channel'](),
    m['admin.traffic.growth.engaged'](),
    m['admin.traffic.growth.engagementRate'](),
    ...(sitewide
      ? [
          m['admin.traffic.growth.landings'](),
          m['admin.traffic.growth.attributedSignups'](),
        ]
      : [m['admin.traffic.growth.requests']()]),
  ];
  return (
    <>
      {(sources.length > 1 || search || activeChannel) && (
        <div
          data-source-controls
          className={cn(
            'flex min-w-0 flex-wrap items-center gap-1.5',
            channels.length > 1
              ? 'max-sm:[&>label]:basis-full max-sm:[&>select]:grow'
              : 'max-sm:[&>label]:flex-1'
          )}
        >
          <DirectorySearch
            label={m['admin.traffic.growth.search']()}
            value={search}
            change={setSearch}
          />
          {channels.length > 1 && (
            <select
              aria-label={m['admin.traffic.growth.channel']()}
              className={selectClass}
              value={activeChannel ?? ''}
              onChange={(event) => setChannel(event.target.value)}
            >
              <option value="">
                {m['admin.traffic.reports.allChannels']()}
              </option>
              {channels.map((key) => (
                <option key={key} value={key}>
                  {channelLabels[key]()}
                </option>
              ))}
            </select>
          )}
          <DirectorySort
            label={m['admin.traffic.growth.sort']()}
            options={(Object.keys(sortLabels) as Sort[])
              .filter((key) => key !== 'delta' || data.hasPreviousData)
              .map((key) => [key, sortLabels[key]()])}
            change={setSort}
            order={order}
          />
        </div>
      )}
      <div className="min-w-0">
        <TrafficTable
          embedded
          numeric={columns
            .map((_, i) => i)
            .filter(
              (i) =>
                i > 0 &&
                i !== (data.hasPreviousData ? 3 : 2) &&
                (!sitewide || i !== columns.length - 2)
            )}
          title={m['admin.traffic.growth.attribution']()}
          columns={columns}
          rows={matching.map((row) => ({
            key: row.sourceHost,
            cells: [
              <SourceName host={row.sourceHost} />,
              row.humanTotal,
              ...(data.hasPreviousData ? [changeLabel(row)] : []),
              channelLabels[row.channel](),
              row.humanEngaged,
              ratio(row.humanEngaged, row.humanTotal),
              ...(sitewide
                ? [
                    row.topLandings.length ? (
                      <ul className="flex min-w-0 items-center gap-1 font-mono text-xs whitespace-nowrap">
                        {row.topLandings.slice(0, 2).map((landing, index) => (
                          <li
                            key={landing.pathGroup}
                            className="flex min-w-0 items-center gap-1"
                            title={landing.pathGroup}
                          >
                            {index > 0 && <span aria-hidden="true">·</span>}
                            <PublicPageLink
                              path={landing.pathGroup}
                              onOpen={
                                onOpenPage &&
                                (() => onOpenPage(landing.pathGroup))
                              }
                            />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      emptyValue
                    ),
                    row.signups ?? emptyValue,
                  ]
                : [row.requests]),
            ],
          }))}
        />
      </div>
      {data.sourcesTruncated && (
        <p className="text-muted-foreground text-xs">
          {m['admin.traffic.reports.truncated']()}
        </p>
      )}
    </>
  );
}

type GrowthTimelineProps = {
  comparison?: TrafficOverviewResponse['todayComparison'];
  range: GrowthRange;
  /** Locks the timeline to one page in the page report. */
  fixedGroup?: string;
  /** Opens the selected landing page's report. */
  onOpenPage?: (path: string) => void;
  refreshKey?: number;
  renderFacts?: (data: TrafficGrowthResponse) => ReactNode;
};

export function TrafficGrowthTimeline(props: GrowthTimelineProps) {
  return <GrowthTimeline key={props.fixedGroup ?? ''} {...props} />;
}

function GrowthTimeline({
  comparison,
  range,
  fixedGroup,
  onOpenPage,
  refreshKey = 0,
  renderFacts,
}: GrowthTimelineProps) {
  const [page, setPage] = useState('');
  const [weeklyGranularity, setWeeklyGranularity] =
    useState<GrowthGranularity>('day');
  const [metric, setMetric] = useState<Metric>('humanTotal');
  const [breakdown, setBreakdown] = useState<Breakdown>('total');
  const [mode, setMode] = useState<Mode>('line');
  const [selection, setSelection] = useState<{
    bucket: string;
    range: GrowthRange;
    refreshKey: number;
  }>();
  const [tracks, setTracks] = useState<Track[]>([]);
  const group = fixedGroup ?? page;
  const validSelection =
    selection?.range === range && selection.refreshKey === refreshKey;
  if (selection && !validSelection) setSelection(undefined);
  const selectedBucket = validSelection ? selection.bucket : '';
  function setSelectedBucket(bucket: string) {
    setSelection(bucket ? { bucket, range, refreshKey } : undefined);
  }
  const granularity = growthGranularity(range, weeklyGranularity);
  const scope = { group, range, granularity };
  const query = useQuery(growthQuery(scope, refreshKey));
  const detail = useQuery({
    ...growthQuery(scope, refreshKey, selectedBucket),
    enabled: !!selectedBucket,
  });
  const data = query.isError ? undefined : query.data;
  const tableData = data && (selectedBucket ? detail.data : data);
  const showBreakdown = metric === 'humanTotal' || metric === 'requests';
  const dimension = group && breakdown === 'pages' ? 'sources' : breakdown;
  const values = data ? breakdownSeries(data, metric, dimension) : [];
  const buckets = data ? bucketGrid(data) : [];
  const hourly = granularity === 'hour';
  const coverage = group ? data?.todayComparison : comparison;
  const prior =
    range === 'today' &&
    metric === 'humanTotal' &&
    dimension === 'total' &&
    mode === 'line' &&
    coverage?.hours &&
    coverage.currentHours === coverage.hours &&
    coverage.previousHours === coverage.hours &&
    coverage.hours === buckets.length - 1
      ? coverage.previousHumans
      : undefined;
  const mainPoints = data ? plotValues(buckets, data.series, values) : [];
  const labels = values.map((entry) => entry.label);
  if (prior) {
    labels[0] = m['admin.traffic.today']() + ' · ' + metricLabels.humanTotal();
    labels.push(m['admin.traffic.yesterdayLine']());
    for (const point of mainPoints)
      point.series1 = prior[point.bucket.slice(11, 13)] ?? null;
  }
  const conversionValues: SeriesValue[] = [
    {
      label: m['admin.traffic.growth.signups'](),
      value: (point) => point.signups,
    },
    {
      label: m['admin.traffic.growth.trials'](),
      value: (point) => point.guestTrials,
    },
  ];
  const crawlerValues = crawlerSeries();

  function changeScope(path: string) {
    setPage(path);
    setSelectedBucket('');
    setTracks((current) => current.filter((track) => track === 'crawlers'));
  }

  return (
    <section
      className="min-w-0 space-y-3"
      aria-label={m['admin.traffic.trendTitle']()}
    >
      {data && data.series.length > 0 && renderFacts?.(data)}
      <Card className="min-w-0" size="sm">
        <CardContent className="min-w-0 space-y-3">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="text-base font-semibold">
                {m['admin.traffic.trendTitle']()}
              </h3>
              {range === 'today' && fixedGroup ? (
                <span className="text-muted-foreground text-xs">
                  {m['admin.traffic.todayBasis']()}
                </span>
              ) : (
                <TrafficPeriod since={data?.since} />
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 max-sm:[&>select]:flex-auto max-sm:[&>select]:text-xs">
              {!fixedGroup && (
                <ScopeSelect reportOnly group={group} onGroup={changeScope} />
              )}
              {range === '7d' && (
                <select
                  aria-label={m['admin.traffic.growth.granularity']()}
                  className={selectClass}
                  value={weeklyGranularity}
                  onChange={(event) => {
                    setWeeklyGranularity(
                      event.target.value as GrowthGranularity
                    );
                    setSelectedBucket('');
                  }}
                >
                  <option value="day">
                    {m['admin.traffic.growth.daily']()}
                  </option>
                  <option value="hour">
                    {m['admin.traffic.growth.hourly']()}
                  </option>
                </select>
              )}
              <select
                aria-label={m['admin.traffic.growth.metric']()}
                className={selectClass}
                value={metric}
                onChange={(event) => setMetric(event.target.value as Metric)}
              >
                {(Object.keys(metricLabels) as Metric[]).map((key) => (
                  <option key={key} value={key}>
                    {metricLabels[key]()}
                  </option>
                ))}
              </select>
              {showBreakdown && (
                <select
                  aria-label={m['admin.traffic.growth.breakdown']()}
                  className={selectClass}
                  value={dimension}
                  onChange={(event) =>
                    setBreakdown(event.target.value as Breakdown)
                  }
                >
                  {(Object.keys(breakdownLabels) as Breakdown[])
                    .filter((key) => !group || key !== 'pages')
                    .map((key) => (
                      <option key={key} value={key}>
                        {breakdownLabels[key]()}
                      </option>
                    ))}
                </select>
              )}
              <select
                aria-label={m['admin.traffic.growth.mode']()}
                className={selectClass}
                value={mode}
                onChange={(event) => setMode(event.target.value as Mode)}
              >
                <option value="stack">
                  {m['admin.traffic.growth.stack']()}
                </option>
                <option value="line">{m['admin.traffic.growth.line']()}</option>
              </select>
            </div>
          </div>

          {query.isPending ? (
            <GrowthMessage>{m['admin.traffic.loading']()}</GrowthMessage>
          ) : query.isError || !data ? (
            <GrowthMessage error>
              {trafficAccessMessage(query.error) ??
                m['admin.traffic.growth.error']()}
            </GrowthMessage>
          ) : (
            <>
              <TrafficPlot
                key={JSON.stringify([
                  group,
                  range,
                  granularity,
                  metric,
                  dimension,
                  labels,
                ])}
                title={m['admin.traffic.growth.chart']({
                  metric: metricLabels[metric](),
                })}
                points={mainPoints}
                comparisonLine={Boolean(prior)}
                series={labels}
                mode={mode}
                selected={selectedBucket}
                onSelect={setSelectedBucket}
                markers={data.markers}
                hourly={hourly}
                main
                compact={Boolean(fixedGroup)}
              />
              <div
                className="flex flex-wrap items-center gap-1.5 border-t pt-1.5"
                role="group"
                aria-label={m['admin.traffic.growth.tracks']()}
              >
                <span className="text-muted-foreground mr-1 text-xs">
                  {m['admin.traffic.tracksLabel']()}
                </span>
                {(Object.keys(trackLabels) as Track[])
                  .filter(
                    (track) =>
                      (track !== 'gsc' || capabilities.googleTrafficSync) &&
                      (track !== 'payments' || capabilities.billing)
                  )
                  .filter(
                    (track) =>
                      !group || track === 'crawlers' || track === 'payments'
                  )
                  .map((track) => (
                    <label
                      key={track}
                      className="hover:bg-muted has-checked:bg-muted inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs has-checked:font-medium"
                    >
                      <input
                        type="checkbox"
                        className="accent-primary size-3.5"
                        checked={tracks.includes(track)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setTracks((current) =>
                            checked
                              ? [...current, track]
                              : current.filter((item) => item !== track)
                          );
                        }}
                      />
                      {trackLabels[track]()}
                    </label>
                  ))}
              </div>
              {!group && tracks.includes('conversions') && (
                <TrackPanel title={trackLabels.conversions()}>
                  <TrafficPlot
                    title={trackLabels.conversions()}
                    points={plotValues(buckets, data.series, conversionValues)}
                    series={conversionValues.map((entry) => entry.label)}
                    hourly={hourly}
                  />
                </TrackPanel>
              )}
              {tracks.includes('crawlers') && (
                <TrackPanel title={trackLabels.crawlers()}>
                  <TrafficPlot
                    title={trackLabels.crawlers()}
                    points={plotValues(buckets, data.series, crawlerValues)}
                    series={crawlerValues.map((entry) => entry.label)}
                    hourly={hourly}
                  />
                </TrackPanel>
              )}
              {!group && tracks.includes('gsc') && (
                <GscTrack data={data} refreshKey={refreshKey} />
              )}
              {capabilities.billing && tracks.includes('payments') && (
                <PaymentTrack
                  scope={scope}
                  buckets={buckets}
                  refreshKey={refreshKey}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>
      {data && (data.series.length > 0 || data.sources.length > 0) && (
        <Card size="sm" className="min-w-0">
          <CardContent className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 className="text-base font-semibold">
                  {m['admin.traffic.growth.attribution']()}
                </h3>
                {data.series.length > 0 && (
                  <select
                    className={`${selectClass} text-xs`}
                    aria-label={m['admin.traffic.growth.bucket']()}
                    value={selectedBucket}
                    onChange={(event) => setSelectedBucket(event.target.value)}
                  >
                    <option value="">
                      {m['admin.traffic.growth.fullPeriod']()}
                    </option>
                    {data.series.map(({ bucket }) => (
                      <option key={bucket} value={bucket}>
                        {trafficDate(bucket, hourly)} UTC
                        {bucket === buckets.at(-1) &&
                          ' · ' + m['admin.traffic.directory.ongoing']()}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {tableData?.hasPreviousData && !detail.isError && (
                <p className="text-muted-foreground text-xs wrap-anywhere">
                  {selectedBucket
                    ? m['admin.traffic.growth.bucketComparison']()
                    : tableData.range === 'today'
                      ? m['admin.traffic.sourceCompare']({
                          end: tableData.previousUntil.slice(11, 16),
                        })
                      : m['admin.traffic.growth.comparison']({
                          previous: `${trafficDate(tableData.previousSince)} – ${trafficDate(tableData.previousUntil)}`,
                        })}
                </p>
              )}
            </div>
            {selectedBucket && detail.isPending ? (
              <GrowthMessage>{m['admin.traffic.loading']()}</GrowthMessage>
            ) : selectedBucket && detail.isError ? (
              <GrowthMessage error>
                {trafficAccessMessage(detail.error) ??
                  m['admin.traffic.growth.error']()}
              </GrowthMessage>
            ) : tableData ? (
              <SourceTable data={tableData} onOpenPage={onOpenPage} />
            ) : null}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
