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
import { pageInventory } from '@/lib/crawler-report';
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
  trafficDate,
  TrafficTable,
} from './-traffic-charts';
import { trafficAccessMessage } from './-traffic-history';
import { paymentReportError } from './-traffic-money';
import { PublicPageLink } from './-traffic-pages';
import {
  channelLabels,
  sourceDisplayName,
  SourceName,
} from './-traffic-source';
import {
  toolbarSelect,
  TrafficPeriod,
  TrafficToolControls,
} from './-traffic-toolbar';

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
type Breakdown = 'sources' | 'channels' | 'types' | 'pages';
type Mode = 'stack' | 'line';
type Track = 'conversions' | 'crawlers' | 'gsc' | 'payments';
type Series = { id: string; label: string };
type SeriesValue = {
  label: string;
  value: (point: GrowthSeriesPoint) => number | null;
};
type ChartPoint = { bucket: string } & Record<string, string | number | null>;

const overviewEndpoint = '/api/admin/analytics/traffic/overview';
const publicPages = pageInventory().filter(
  ({ section }) => section !== 'unmapped'
);
const metricLabels = {
  humanTotal: m['admin.traffic.growth.humans'],
  humanEngaged: m['admin.traffic.growth.engaged'],
  humanVisitors: m['admin.traffic.growth.visitors'],
  crawlers: m['admin.traffic.growth.crawlers'],
  requests: m['admin.traffic.growth.requests'],
};
const breakdownLabels = {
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
const chartColors = [
  'oklch(63% .17 252)',
  'oklch(64% .15 162)',
  'oklch(69% .17 57)',
  'oklch(60% .19 306)',
  'oklch(64% .18 15)',
  'oklch(66% .05 220)',
  'oklch(64% .02 250)',
  'oklch(48% .04 250)',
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
  if (metric !== 'humanTotal' && metric !== 'requests') {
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
  const markerBuckets = [...new Set(markers.map((marker) => marker.bucket))];
  const hasPoints = points.some((point) =>
    entries.some(({ id }) => point[id] !== null)
  );
  const observed = points.filter((point) =>
    visible.some(({ id }) => point[id] !== null)
  );
  const drill = (bucket: unknown) => {
    if (
      typeof bucket === 'string' &&
      observed.some((point) => point.bucket === bucket)
    ) {
      onSelect?.(bucket);
    }
  };
  const drawDot = (
    point: Pick<DotProps, 'cx' | 'cy' | 'fill'> & { payload?: ChartPoint },
    radius: number
  ) => (
    <Dot
      cx={point.cx}
      cy={point.cy}
      r={radius}
      fill={point.fill}
      className={onSelect ? 'cursor-pointer' : undefined}
      onClick={onSelect ? () => drill(point.payload?.bucket) : undefined}
    />
  );

  return (
    <div className={compact ? 'contents' : 'min-w-0 space-y-2'}>
      {hasPoints || markers.length > 0 ? (
        <>
          <ChartContainer
            aria-label={title}
            data-growth-plot={main ? 'main' : 'track'}
            config={config}
            className={`aspect-auto w-full min-w-0 ${compact ? 'h-40 basis-full sm:h-48' : main ? 'h-56 sm:h-72' : 'h-32'}`}
          >
            <Chart
              data={points}
              accessibilityLayer
              margin={{ left: 0, right: 10 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="bucket"
                scale="band"
                tickFormatter={label}
                minTickGap={hourly ? 24 : 18}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                width={42}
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
                    strokeWidth={2}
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
                    setFocused((current) =>
                      current.includes(id)
                        ? current.filter((key) => key !== id)
                        : [...current, id]
                    )
                  }
                >
                  <span
                    aria-hidden="true"
                    className="size-2.5 shrink-0 rounded-sm"
                    style={{
                      backgroundColor: config[id].color,
                    }}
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
        <details
          open={compact || undefined}
          className="text-muted-foreground basis-full text-xs"
        >
          <summary className="cursor-pointer py-1">
            {m['admin.traffic.growth.events']({ count: markers.length })}
          </summary>
          <ul
            className={
              compact
                ? 'mt-1 space-y-1'
                : 'mt-1 max-h-28 space-y-1 overflow-auto'
            }
          >
            {markers.map((marker, index) => (
              <li key={index} className="wrap-anywhere">
                {trafficDate(marker.at)} · {markerName(marker)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {onSelect && observed.length > 0 && (
        <select
          className={`${selectClass} h-8 max-w-full text-xs`}
          aria-label={m['admin.traffic.growth.bucket']()}
          value={selected ?? ''}
          onChange={(event) => onSelect(event.target.value)}
        >
          <option value="">{m['admin.traffic.growth.fullPeriod']()}</option>
          {selected && !observed.some((point) => point.bucket === selected) && (
            <option value={selected}>{label(selected)}</option>
          )}
          {observed.map(({ bucket }) => (
            <option key={bucket} value={bucket}>
              {label(bucket)}
            </option>
          ))}
        </select>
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
  return row.deltaRate === null
    ? change
    : `${change} (${signed(row.deltaRate, 'percent')})`;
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
    (row) => row.humanTotal > 0 || (sitewide && (row.signups ?? 0) > 0)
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
    m['admin.traffic.growth.channel'](),
    m['admin.traffic.growth.currentHumans'](),
    ...(data.hasPreviousData ? [m['admin.traffic.growth.change']()] : []),
    m['admin.traffic.growth.engagement'](),
    m['admin.traffic.growth.landings'](),
    ...(sitewide ? [m['admin.traffic.growth.attributedSignups']()] : []),
  ];
  return (
    <>
      {(sitewide || sources.length > 1 || search) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label={m['admin.traffic.growth.search']()}
            placeholder={m['admin.traffic.growth.search']()}
            className={`${selectClass} w-full sm:w-auto`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <select
            aria-label={m['admin.traffic.growth.channel']()}
            className={selectClass}
            value={activeChannel ?? ''}
            onChange={(event) => setChannel(event.target.value)}
          >
            <option value="">{m['admin.traffic.reports.allChannels']()}</option>
            {channels.map((key) => (
              <option key={key} value={key}>
                {channelLabels[key]()}
              </option>
            ))}
          </select>
          <select
            aria-label={m['admin.traffic.growth.sort']()}
            className={selectClass}
            value={order}
            onChange={(event) => setSort(event.target.value as Sort)}
          >
            {(Object.keys(sortLabels) as Sort[]).map((key) => (
              <option
                key={key}
                value={key}
                disabled={key === 'delta' && !data.hasPreviousData}
              >
                {m['admin.traffic.growth.sortLabel']({
                  metric: sortLabels[key](),
                })}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="min-w-0 sm:[&_td]:whitespace-normal sm:[&_th]:whitespace-normal">
        <TrafficTable
          title={m['admin.traffic.growth.attribution']()}
          columns={columns}
          rows={matching.map((row) => ({
            key: row.sourceHost,
            cells: [
              <SourceName host={row.sourceHost} />,
              channelLabels[row.channel](),
              row.humanTotal,
              ...(data.hasPreviousData ? [changeLabel(row)] : []),
              `${count(row.humanEngaged)} / ${ratio(row.humanEngaged, row.humanTotal)}`,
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
                          onOpenPage && (() => onOpenPage(landing.pathGroup))
                        }
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                emptyValue
              ),
              ...(sitewide ? [row.signups ?? emptyValue] : []),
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
  initialRange?: GrowthRange;
  /** Locks the timeline to one page in the page report. */
  fixedGroup?: string;
  /** Opens the selected landing page's report. */
  onOpenPage?: (path: string) => void;
  refreshKey?: number;
  periodTarget?: HTMLElement | null;
  factsTarget?: HTMLElement | null;
  renderFacts?: (
    data: TrafficGrowthResponse | undefined,
    range: GrowthRange
  ) => ReactNode;
};

export function TrafficGrowthTimeline(props: GrowthTimelineProps) {
  return <GrowthTimeline key={props.fixedGroup ?? ''} {...props} />;
}

function GrowthTimeline({
  initialRange = '7d',
  fixedGroup,
  onOpenPage,
  refreshKey = 0,
  periodTarget,
  factsTarget,
  renderFacts,
}: GrowthTimelineProps) {
  const [page, setPage] = useState('');
  const [rangeState, setRangeState] = useState({
    initial: initialRange,
    extended: false,
    refresh: refreshKey,
  });
  const [weeklyGranularity, setWeeklyGranularity] =
    useState<GrowthGranularity>('day');
  const [metric, setMetric] = useState<Metric>('humanTotal');
  const [breakdown, setBreakdown] = useState<Breakdown>('sources');
  const [mode, setMode] = useState<Mode>('stack');
  const [selectedBucket, setSelectedBucket] = useState('');
  const [tracks, setTracks] = useState<Track[]>([]);
  const group = fixedGroup ?? page;
  const range =
    rangeState.extended && rangeState.initial === initialRange
      ? '90d'
      : initialRange;
  if (
    rangeState.initial !== initialRange ||
    rangeState.refresh !== refreshKey
  ) {
    setRangeState({
      initial: initialRange,
      extended: rangeState.initial === initialRange && rangeState.extended,
      refresh: refreshKey,
    });
    setSelectedBucket('');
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
      aria-label={m['admin.traffic.growth.title']()}
    >
      <Card className="min-w-0" size="sm">
        <CardContent
          className={
            fixedGroup
              ? 'flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 [&>section]:w-full'
              : 'min-w-0 space-y-3'
          }
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="mr-auto text-sm font-semibold">
              {m['admin.traffic.growth.title']()}
            </h3>
            <TrafficToolControls target={periodTarget}>
              <TrafficPeriod
                since={data?.since}
                compact={Boolean(renderFacts)}
              />
            </TrafficToolControls>
          </div>
          {renderFacts && (
            <TrafficToolControls target={factsTarget}>
              {renderFacts(data, range)}
            </TrafficToolControls>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {!fixedGroup && (
              <select
                aria-label={m['admin.traffic.reports.scope']()}
                className={`${selectClass} w-full font-mono lg:w-auto lg:max-w-56`}
                value={group}
                onChange={(event) => changeScope(event.target.value)}
              >
                <option value="">{m['admin.traffic.growth.sitewide']()}</option>
                {publicPages.map(({ path }) => (
                  <option key={path} value={path}>
                    {path}
                  </option>
                ))}
              </select>
            )}
            {initialRange !== '90d' && (
              <Button
                type="button"
                variant={range === '90d' ? 'secondary' : 'outline'}
                size="sm"
                aria-label={m['admin.traffic.growth.extendedRange']()}
                aria-pressed={range === '90d'}
                onClick={() => {
                  setRangeState({
                    initial: initialRange,
                    extended: range !== '90d',
                    refresh: refreshKey,
                  });
                  setSelectedBucket('');
                }}
              >
                90d
              </Button>
            )}
            {range === '7d' && (
              <select
                aria-label={m['admin.traffic.growth.granularity']()}
                className={selectClass}
                value={weeklyGranularity}
                onChange={(event) => {
                  setWeeklyGranularity(event.target.value as GrowthGranularity);
                  setSelectedBucket('');
                }}
              >
                <option value="day">{m['admin.traffic.growth.daily']()}</option>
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
              <option value="stack">{m['admin.traffic.growth.stack']()}</option>
              <option value="line">{m['admin.traffic.growth.line']()}</option>
            </select>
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
                  values.map((entry) => entry.label),
                ])}
                title={m['admin.traffic.growth.chart']({
                  metric: metricLabels[metric](),
                })}
                points={plotValues(buckets, data.series, values)}
                series={values.map((entry) => entry.label)}
                mode={mode}
                selected={selectedBucket}
                onSelect={setSelectedBucket}
                markers={data.markers}
                hourly={hourly}
                main
                compact={Boolean(fixedGroup)}
              />
              <div
                className="flex flex-wrap gap-x-4 gap-y-1"
                role="group"
                aria-label={m['admin.traffic.growth.tracks']()}
              >
                {(Object.keys(trackLabels) as Track[])
                  .filter(
                    (track) => track !== 'gsc' || capabilities.googleTrafficSync
                  )
                  .filter(
                    (track) =>
                      !group || track === 'crawlers' || track === 'payments'
                  )
                  .map((track) => (
                    <label
                      key={track}
                      className="inline-flex min-h-8 items-center gap-1.5 text-xs"
                    >
                      <input
                        type="checkbox"
                        className="accent-primary size-4"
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
              {tracks.includes('payments') && (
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
      {data && selectedBucket && (
        <div
          className="flex flex-wrap items-center gap-x-2 text-sm"
          aria-live="polite"
        >
          <span>
            {m['admin.traffic.growth.selected']({
              bucket: trafficDate(selectedBucket, hourly),
            })}
          </span>
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => setSelectedBucket('')}
          >
            {m['admin.traffic.growth.fullPeriod']()}
          </Button>
        </div>
      )}
      {data && selectedBucket && detail.isPending ? (
        <GrowthMessage>{m['admin.traffic.loading']()}</GrowthMessage>
      ) : data && selectedBucket && detail.isError ? (
        <GrowthMessage error>
          {trafficAccessMessage(detail.error) ??
            m['admin.traffic.growth.error']()}
        </GrowthMessage>
      ) : tableData ? (
        <>
          {(!fixedGroup || tableData.hasPreviousData) && (
            <p className="text-muted-foreground text-xs wrap-anywhere">
              {tableData.hasPreviousData
                ? selectedBucket
                  ? m['admin.traffic.growth.bucketComparison']()
                  : m['admin.traffic.growth.comparison']({
                      previous: `${trafficDate(tableData.previousSince)} – ${trafficDate(tableData.previousUntil)}`,
                      current: `${trafficDate(tableData.since)} – ${trafficDate(tableData.until)}`,
                    })
                : m['admin.traffic.growth.noPrevious']()}
            </p>
          )}
          <SourceTable data={tableData} onOpenPage={onOpenPage} />
        </>
      ) : null}
    </section>
  );
}
