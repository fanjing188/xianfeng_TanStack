import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';

import { envConfigs } from '@/config';
import { apiPatch } from '@/lib/api-client';
import {
  crawlerGroups,
  discoveryPaths,
  isCrawlerFamily,
  isEventPath,
  matrix,
  sampleGroup,
  summarizePage,
} from '@/lib/crawler-report';
import type { CrawlerEventsResponse } from '@/lib/crawler-types';
import type {
  CrawlerSamplesResponse,
  TrafficBotsResponse,
  TrafficClass,
  TrafficFunnelResponse,
  TrafficRange,
  TrafficSamplesResponse,
} from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

import { CrawlerActivity } from './-crawler-activity';
import {
  classLabels,
  count,
  emptyValue,
  ReasonBadges,
  TrafficTable,
} from './-traffic-charts';
import {
  toolbarControls,
  toolbarRow,
  toolbarSelect,
  TrafficToolControls,
} from './-traffic-toolbar';

const statusBands = ['2xx', '3xx', '4xx', '5xx'] as const;
const reportViews = {
  pages: m['admin.traffic.v12.crawler.pages'],
  activity: m['admin.traffic.v12.crawler.activity'],
  samples: m['admin.traffic.v12.crawler.samples'],
};
const activityViews = {
  timeline: m['admin.traffic.v12.crawler.timeline'],
  heatmap: m['admin.traffic.v12.crawler.heatmap'],
  revisits: m['admin.traffic.v12.crawler.revisits'],
};
const activityLabels = {
  timeline: m['admin.traffic.shell.crawlFlow'],
  heatmap: m['admin.traffic.shell.crawlHeatmap'],
  revisits: m['admin.traffic.shell.crawlRevisits'],
};
const rangeLabels = {
  today: m['admin.traffic.today'],
  '24h': m['admin.analytics.range_24h'],
  '7d': m['admin.analytics.range_7d'],
  '30d': m['admin.analytics.range_30d'],
};
const selectClass =
  'border-input bg-background h-8 max-w-full rounded-lg border px-2 text-sm';
const dateFormat = (seconds: boolean) =>
  new Intl.DateTimeFormat(getLocale(), {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
    hourCycle: 'h23',
  });

function beijingTime(time: string | number | null | undefined) {
  if (time == null || !Number.isFinite(new Date(time).getTime()))
    return emptyValue;
  return dateFormat(true).format(new Date(time));
}

function hourWindow(time: string) {
  const start = Date.parse(time);
  if (!Number.isFinite(start)) return emptyValue;
  const end = new Intl.DateTimeFormat(getLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Shanghai',
    hourCycle: 'h23',
  }).format(start + 59 * 60_000);
  return `${dateFormat(false).format(start)}–${end}`;
}

type MatrixFilter = 'observed' | 'unseen' | 'errors' | 'discovery';
type Summary = ReturnType<typeof summarizePage>;
type StatusBand = (typeof statusBands)[number];
type Filters = { family?: string; group?: string; status?: StatusBand };
type Source = 'events' | 'samples';
type Request = <T>(
  endpoint: 'bots' | 'samples' | 'funnel',
  range: TrafficRange,
  signal: AbortSignal,
  options?: Record<string, string | undefined>
) => Promise<T>;
type QueryProps = {
  range: TrafficRange;
  refresh: number;
  request: Request;
  queryPrefix: string;
  isDenied: (error: unknown) => boolean;
};

function statusLabel(status: number) {
  return status === 304
    ? `304 · ${m['admin.traffic.crawler.not_modified']()}`
    : String(status);
}

function AnalysisCopy({ text }: { text: string }) {
  const [result, setResult] = useState<'copied' | 'failed'>();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setResult('copied');
          } catch {
            setResult('failed');
          }
        }}
      >
        {m['admin.traffic.crawler.copy']()}
      </Button>
      <span role="status" className="text-muted-foreground text-xs">
        {result === 'copied'
          ? m['admin.traffic.crawler.copied']()
          : result === 'failed'
            ? m['admin.traffic.crawler.copy_failed']()
            : ''}
      </span>
    </div>
  );
}

function QueryResult({
  error,
  failed,
  denied,
  retry,
  children,
}: {
  error: unknown;
  failed: boolean;
  denied: QueryProps['isDenied'];
  retry: () => void;
  children?: ReactNode;
}) {
  if (failed)
    return (
      <div
        role="alert"
        className="text-destructive flex flex-wrap items-center gap-2 text-sm"
      >
        {denied(error)
          ? m['admin.traffic.read_denied']()
          : m['admin.traffic.load_error']()}
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          {m['admin.traffic.retry']()}
        </Button>
      </div>
    );
  return (
    children ?? (
      <p role="status" className="text-muted-foreground text-sm">
        {m['admin.traffic.loading']()}
      </p>
    )
  );
}

function HumanContext({
  group,
  range,
  request,
  queryPrefix,
  isDenied,
  refresh,
}: QueryProps & { group: string }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: [queryPrefix, 'funnel', 'crawler-context', range, group, refresh],
    queryFn: ({ signal }) =>
      request<TrafficFunnelResponse>('funnel', range, signal, {
        pathGroup: group,
      }),
    enabled: open,
    retry: false,
  });
  const steps = query.data?.steps;
  return (
    <section className="min-w-0 space-y-2 rounded-lg border p-3">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {m['admin.traffic.crawler.human']()}
      </Button>
      {open && (
        <>
          <QueryResult
            error={query.error}
            failed={query.isError}
            denied={isDenied}
            retry={() => void query.refetch()}
          >
            {steps && (
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div>
                  <dt>{m['admin.traffic.crawler.human_visitors']()}</dt>
                  <dd className="font-semibold tabular-nums">
                    {count(steps.humanVisitors)}
                  </dd>
                </div>
                <div>
                  <dt>{m['admin.traffic.crawler.human_engaged']()}</dt>
                  <dd className="font-semibold tabular-nums">
                    {count(steps.humanEngaged)}
                  </dd>
                </div>
              </dl>
            )}
          </QueryResult>
        </>
      )}
    </section>
  );
}

function duration(value: number | null) {
  if (value == null || !Number.isFinite(value) || value < 0) return emptyValue;
  const [size, unit] =
    value >= 86_400_000
      ? [86_400_000, 'day']
      : value >= 3_600_000
        ? [3_600_000, 'hour']
        : value >= 60_000
          ? [60_000, 'minute']
          : value >= 1_000
            ? [1_000, 'second']
            : [1, 'millisecond'];
  return new Intl.NumberFormat(getLocale(), {
    style: 'unit',
    unit,
    maximumFractionDigits: 2,
  }).format(value / size);
}

function proofLabel(proof: string) {
  if (proof === 'provider_verified') return m['admin.geoEdge.verified']();
  if (proof === 'provider_mismatch') return m['admin.geoEdge.mismatch']();
  if (proof === 'google_verified')
    return m['admin.traffic.crawler.google_verified']();
  if (proof === 'edge_bot') return m['admin.traffic.crawler.edge_bot']();
  if (proof === 'ua_only') return m['admin.traffic.crawler.ua_only']();
  return m['admin.traffic.crawler.unknown_proof']();
}

function EventEvidence({
  data,
  showRevisits,
}: {
  data: CrawlerEventsResponse;
  showRevisits: boolean;
}) {
  const { metrics } = data;
  return (
    <div className="space-y-3 rounded-lg border p-3 text-sm">
      <p className="text-muted-foreground text-xs">
        {m['admin.traffic.crawler.event_window']({
          since: beijingTime(data.since),
          asOf: beijingTime(data.asOf),
          started: beijingTime(data.startedAt),
        })}
      </p>
      <p className="text-muted-foreground text-xs">
        {m['admin.traffic.crawler.event_health']({
          dropped: count(data.dropped),
          failed: count(data.failed),
          last: beijingTime(data.lastSuccess),
        })}
      </p>
      {showRevisits && (
        <div className="space-y-1">
          <p>
            {metrics
              ? m['admin.traffic.crawler.event_metrics']({
                  count: count(metrics.count),
                })
              : m['admin.traffic.crawler.no_eligible']()}
          </p>
          {metrics && (
            <>
              <p>
                {m['admin.traffic.crawler.event_last']({
                  time: beijingTime(metrics.last),
                })}
              </p>
              <p>
                {m['admin.traffic.crawler.event_median']({
                  value: duration(metrics.truncated ? null : metrics.medianMs),
                })}
              </p>
              {metrics.truncated && <p>{m['admin.geo.alert_coverage']()}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function CrawlerTimeline({
  filters,
  setFilters,
  preference,
  controls,
  setPreference,
  copyBase,
  range,
  refresh,
  request,
  queryPrefix,
  isDenied,
}: QueryProps & {
  filters: Filters;
  setFilters: (filters: Filters) => void;
  preference?: Source;
  controls: ReactNode;
  setPreference: (source: Source) => void;
  copyBase?: string;
}) {
  const { group, family, status } = filters;
  const [{ page, asOf, source: pagedSource }, setPagination] = useState<{
    page: number;
    asOf?: string;
    source?: Source;
  }>({ page: 1 });
  const selectedSource = preference ?? pagedSource;
  const eventPage = selectedSource === 'samples' ? 1 : page;
  const eventAsOf = selectedSource === 'samples' ? undefined : asOf;
  const events = useQuery({
    queryKey: [
      queryPrefix,
      'bots',
      'events',
      range,
      family,
      group,
      status,
      eventPage,
      eventAsOf,
      refresh,
    ],
    queryFn: ({ signal }) =>
      request<CrawlerEventsResponse>('bots', range, signal, {
        view: 'events',
        group,
        family,
        status,
        page: String(eventPage),
        pageSize: '25',
        asOf: eventAsOf,
      }),
    enabled: selectedSource !== 'samples',
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // Keep an enabled source while an event page turns over. An error or a
  // disabled collector is never treated as a successful verified observation.
  const active =
    selectedSource ?? (events.data?.enabled === false ? 'samples' : 'events');
  const groupedPath = group ? sampleGroup(group) : undefined;
  const canSample = !group || !!groupedPath;
  const usingSamples = active === 'samples' && canSample;
  const samples = useQuery({
    queryKey: [
      queryPrefix,
      'samples',
      'crawlers',
      range,
      family,
      group,
      status,
      page,
      asOf,
      refresh,
    ],
    queryFn: ({ signal }) =>
      request<CrawlerSamplesResponse>('samples', range, signal, {
        scope: 'crawlers',
        group: groupedPath,
        family,
        status,
        page: String(page),
        pageSize: '25',
        asOf,
      }),
    enabled: usingSamples,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const query = active === 'samples' ? samples : events;
  const data = query.data;
  const eventData = active === 'events' ? events.data : undefined;
  function selectSource(source: Source) {
    setPagination({ page: 1 });
    setPreference(source);
  }
  function turnPage(next: number, snapshot: string) {
    setPagination({ page: next, asOf: snapshot, source: active });
  }
  const copyLines =
    active === 'samples'
      ? [
          `${m['admin.traffic.crawler.samples']()} · ${m['admin.traffic.crawler.ua_only']()}`,
          ...(data
            ? [
                m['admin.traffic.crawler.sample_total']({
                  count: count(data.total),
                }),
              ]
            : []),
          ...(range === '30d'
            ? [m['admin.traffic.crawler.sample_limit']()]
            : []),
        ]
      : [
          m['admin.traffic.crawler.events'](),
          m['admin.traffic.crawler.proof_method'](),
          ...(eventData?.enabled
            ? [
                m['admin.traffic.crawler.event_window']({
                  since: beijingTime(eventData.since),
                  asOf: beijingTime(eventData.asOf),
                  started: beijingTime(eventData.startedAt),
                }),
                m['admin.traffic.crawler.event_total']({
                  count: count(eventData.total),
                }),
                ...(eventData.metrics
                  ? [
                      m['admin.traffic.crawler.event_metrics']({
                        count: count(eventData.metrics.count),
                      }),
                    ]
                  : []),
              ]
            : []),
        ];
  const text =
    copyBase && data && !query.isError && (usingSamples || eventData?.enabled)
      ? [copyBase, ...copyLines].join('\n')
      : undefined;
  return (
    <div className="min-w-0 space-y-3">
      <div
        data-crawler-filters
        className="flex min-w-0 flex-wrap items-center gap-1 [&_button]:px-1.5 [&_button]:text-xs [&_label>span]:sr-only [&_select]:max-w-32 [&_select]:px-1 [&_select]:text-xs"
      >
        {controls}
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            size="sm"
            variant={active === 'samples' ? 'secondary' : 'outline'}
            aria-pressed={active === 'samples'}
            disabled={!canSample}
            onClick={() => selectSource('samples')}
          >
            {m['admin.traffic.crawler.samples']()}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={active === 'events' ? 'secondary' : 'outline'}
            aria-pressed={active === 'events'}
            onClick={() => selectSource('events')}
          >
            {m['admin.traffic.crawler.events']()}
          </Button>
        </div>
      </div>
      {events.data?.enabled === false && (
        <p className="text-muted-foreground text-xs">
          {m['admin.traffic.crawler.events_disabled']()}
        </p>
      )}
      {!canSample && (
        <p className="text-muted-foreground text-xs">
          {m['admin.traffic.crawler.events_exact_only']()}
        </p>
      )}
      {usingSamples && groupedPath && groupedPath !== group && (
        <p className="text-muted-foreground text-xs">
          {m['admin.traffic.crawler.legacy_group']({ path: groupedPath })}
        </p>
      )}
      {text && <AnalysisCopy key={text} text={text} />}
      {(usingSamples || active === 'events') && (
        <QueryResult
          error={query.error}
          failed={query.isError}
          denied={isDenied}
          retry={() => void query.refetch()}
        >
          {data && (active !== 'events' || eventData?.enabled) && (
            <div className="min-w-0 space-y-3">
              {eventData && (
                <EventEvidence
                  data={eventData}
                  showRevisits={!!group && (!family || family === 'googlebot')}
                />
              )}
              {data.items.length ? (
                <>
                  <p className="text-muted-foreground text-xs">
                    {m['admin.traffic.crawler.time']()} ·{' '}
                    {m['admin.user_detail.timeline_newest_first']()}
                  </p>
                  <ol
                    role="list"
                    aria-label={activityViews.timeline()}
                    start={
                      eventData
                        ? (data.page - 1) * data.pageSize + 1
                        : undefined
                    }
                    className="space-y-2"
                  >
                    {data.items.map((item, index) => {
                      const event = 'safePath' in item ? item : null;
                      const path =
                        'safePath' in item ? item.safePath : item.pathGroup;
                      const observed =
                        'observedAt' in item ? item.observedAt : item.createdAt;
                      const at = new Date(observed);
                      // Neighbors in the current filtered response, not a revisit
                      // metric. Do not bridge pagination or infer gaps from samples.
                      const newer = eventData?.items[index - 1];
                      const gap =
                        event && newer
                          ? new Date(newer.observedAt).getTime() - at.getTime()
                          : NaN;
                      const bot =
                        'family' in item ? item.family : item.botFamily;
                      return (
                        <li key={item.id} className="min-w-0">
                          {Number.isFinite(gap) && gap >= 0 && (
                            <time
                              dateTime={`PT${gap / 1_000}S`}
                              className="text-muted-foreground ms-4 mb-2 block border-s ps-2 text-xs tabular-nums"
                            >
                              <span aria-hidden="true">↓ </span>
                              {duration(gap)}
                            </time>
                          )}
                          <div className="min-w-0 space-y-1 rounded-lg border p-2 text-sm">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              {event && (
                                <span
                                  aria-hidden="true"
                                  className="text-muted-foreground text-xs tabular-nums"
                                >
                                  #
                                  {count(
                                    (data.page - 1) * data.pageSize + index + 1
                                  )}
                                </span>
                              )}
                              <time
                                dateTime={
                                  Number.isFinite(at.getTime())
                                    ? at.toISOString()
                                    : undefined
                                }
                                className="tabular-nums"
                              >
                                {beijingTime(observed)}
                              </time>
                              <span
                                className={`rounded-md border px-1.5 py-0.5 text-xs font-semibold tabular-nums ${
                                  item.statusCode >= 400
                                    ? 'border-destructive/30 bg-destructive/10 text-destructive'
                                    : 'bg-muted'
                                }`}
                              >
                                {statusLabel(item.statusCode)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <Button
                                variant="link"
                                size="sm"
                                className="h-auto max-w-full min-w-0 px-0 text-left font-mono font-semibold wrap-anywhere whitespace-normal"
                                type="button"
                                disabled={!isEventPath(path)}
                                onClick={() =>
                                  setFilters({ ...filters, group: path })
                                }
                              >
                                {path}
                              </Button>
                              {event && (
                                <span className="text-muted-foreground text-xs">
                                  {event.method}
                                </span>
                              )}
                              {isCrawlerFamily(bot) && (
                                <Button
                                  variant="link"
                                  size="sm"
                                  type="button"
                                  className="bg-muted h-auto max-w-full rounded-md px-1.5 py-0.5 text-xs wrap-anywhere whitespace-normal"
                                  onClick={() =>
                                    setFilters({
                                      ...filters,
                                      family: bot,
                                      group: undefined,
                                    })
                                  }
                                >
                                  {bot}
                                </Button>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span className="text-muted-foreground text-xs">
                                {proofLabel(event?.proof ?? 'ua_only')}
                              </span>
                              {event?.kind === 'group' && (
                                <span className="text-muted-foreground text-xs">
                                  {m['admin.traffic.crawler.group_only']()}
                                </span>
                              )}
                              {!!event?.hasQuery && (
                                <span className="text-muted-foreground text-xs">
                                  {m['admin.traffic.crawler.had_query']()}
                                </span>
                              )}
                              {event?.durationMs != null && (
                                <span className="text-muted-foreground text-xs">
                                  {m['admin.traffic.crawler.application_ms']({
                                    ms: count(event.durationMs),
                                  })}
                                </span>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </>
              ) : (
                <p className="text-muted-foreground text-sm">
                  {active === 'events'
                    ? m['admin.traffic.crawler.event_empty']()
                    : m['admin.traffic.crawler.empty_samples']()}
                </p>
              )}
              {data.total > data.pageSize && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    {m['admin.traffic.crawler.pager']({
                      page: count(data.page),
                      pages: count(Math.ceil(data.total / data.pageSize)),
                      count: count(data.total),
                    })}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => turnPage(page - 1, data.asOf)}
                  >
                    {m['admin.traffic.previous']()}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page * data.pageSize >= data.total}
                    onClick={() => turnPage(page + 1, data.asOf)}
                  >
                    {m['admin.traffic.next']()}
                  </Button>
                </div>
              )}
            </div>
          )}
        </QueryResult>
      )}
    </div>
  );
}

export function CrawlerReport({
  data,
  refreshed,
  hasTraffic,
  dataError,
  ...query
}: QueryProps & {
  data?: TrafficBotsResponse;
  refreshed: number;
  hasTraffic?: boolean;
  dataError: boolean;
}) {
  const [sampleToolbar, setSampleToolbar] = useState<HTMLDivElement | null>(
    null
  );
  const [family, setFamily] = useState<string>();
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState<MatrixFilter>();
  const [view, setView] = useState<keyof typeof reportViews>('pages');
  const [activity, setActivity] =
    useState<keyof typeof activityViews>('timeline');
  const [flow, setFlow] = useState<Filters>({});
  const [detail, setDetail] = useState<Filters>();
  const [flowSource, setFlowSource] = useState<Source>();
  const [detailSource, setDetailSource] = useState<Source>();
  const group = detail?.group;
  const humanGroup = group ? sampleGroup(group) : undefined;
  const opener = useRef<HTMLButtonElement>(null);
  const rows = data?.pageBots ?? [];
  const familyTotals = familyRows(data);
  const available =
    !dataError &&
    Array.isArray(data?.pageBots) &&
    (hasTraffic !== false || rows.length > 0 || familyTotals.length > 0);
  const families = [
    ...new Set([
      'googlebot',
      'bingbot',
      ...rows.map((row) => row.botFamily),
      ...familyTotals.map(({ bot }) => bot.botFamily),
      family,
      detail?.family,
      flow.family,
    ]),
  ]
    .filter(isCrawlerFamily)
    .sort();
  const base = matrix(rows, family);
  const observed = base.filter((row) => row.requests > 0).length;
  const ofPath = (path: string) =>
    summarizePage(
      path,
      rows.filter(
        (row) => row.pathGroup === path && (!family || family === row.botFamily)
      )
    );
  const discovery = discoveryPaths.map(ofPath);
  const otherPages = ['/pricing', '/not-found'].map(ofPath);
  const matching = (row: Summary) =>
    row.path.includes(term.trim().toLowerCase());
  const priority = base
    .filter(matching)
    .filter((row) =>
      filter === 'observed'
        ? row.requests > 0
        : filter === 'unseen'
          ? row.requests === 0
          : filter === 'errors'
            ? row.errors > 0
            : true
    );
  const cards = [
    [
      'observed',
      m['admin.traffic.crawler.observed'](),
      `${count(observed)} / ${count(base.length)}`,
    ],
    [
      'unseen',
      m['admin.traffic.crawler.unseen'](),
      count(base.length - observed),
    ],
    [
      'errors',
      m['admin.traffic.crawler.errors'](),
      count(
        [...base, ...discovery, ...otherPages].reduce(
          (sum, row) => sum + row.errors,
          0
        )
      ),
    ],
    [
      'discovery',
      m['admin.traffic.crawler.discovery_requests'](),
      count(discovery.reduce((sum, row) => sum + row.requests, 0)),
    ],
  ] as const;

  function open(button: HTMLButtonElement, filters: Filters) {
    opener.current = button;
    setDetailSource(undefined);
    setDetail(filters);
  }

  function drill(
    value: number,
    path: string,
    label: string,
    selected: Filters
  ) {
    return value > 0 ? (
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0"
        aria-label={m['admin.traffic.crawler.open_count']({
          path,
          label,
          count: count(value),
        })}
        onClick={(event) => open(event.currentTarget, selected)}
      >
        {count(value)}
      </Button>
    ) : (
      emptyValue
    );
  }

  function openFlow(filters: Filters) {
    setFlow(filters);
    setFlowSource(undefined);
    setActivity('timeline');
    setView('activity');
  }

  function timeline(
    filters: Filters,
    setFilters: (filters: Filters) => void,
    mode: keyof typeof activityViews | 'detail' = 'timeline'
  ) {
    const inDetail = mode === 'detail';
    const chart = mode === 'heatmap' || mode === 'revisits';
    const key = JSON.stringify([
      query.range,
      query.refresh,
      filters.family,
      filters.group,
      filters.status,
    ]);
    const controls = (
      <>
        <div className="contents">
          <label className="flex min-w-0 items-center gap-1 text-xs [&_select]:min-w-0">
            <span>{m['admin.traffic.bot_family']()}</span>
            <select
              className={selectClass}
              value={filters.family ?? ''}
              onChange={(event) =>
                setFilters({
                  ...filters,
                  family: event.target.value || undefined,
                })
              }
            >
              <option value="">
                {m['admin.traffic.crawler.all_crawlers']()}
              </option>
              {families.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 items-center gap-1 text-xs [&_select]:min-w-0">
            <span>{m['admin.traffic.crawler.path']()}</span>
            <select
              className={selectClass}
              value={filters.group ?? ''}
              onChange={(event) =>
                setFilters({
                  ...filters,
                  group: event.target.value || undefined,
                })
              }
            >
              <option value="">{m['admin.traffic.crawler.all_pages']()}</option>
              {filters.group && !crawlerGroups.includes(filters.group) && (
                <option>{filters.group}</option>
              )}
              {crawlerGroups.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 items-center gap-1 text-xs [&_select]:min-w-0">
            <span>HTTP</span>
            <select
              className={selectClass}
              value={filters.status ?? ''}
              onChange={(event) =>
                setFilters({
                  ...filters,
                  status: (event.target.value || undefined) as
                    | StatusBand
                    | undefined,
                })
              }
            >
              <option value="">
                {m['admin.traffic.crawler.all_statuses']()}
              </option>
              {statusBands.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          {filters.group && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-auto min-w-0 whitespace-normal"
              onClick={() => setFilters({ ...filters, group: undefined })}
            >
              {filters.family
                ? m['admin.traffic.crawler.all_pages_for']({
                    family: filters.family,
                  })
                : m['admin.traffic.crawler.all_pages']()}
            </Button>
          )}
        </div>
      </>
    );
    return (
      <div className="min-w-0 space-y-3">
        {chart && (
          <div className="flex flex-wrap items-center gap-2">{controls}</div>
        )}
        {filters.group && (
          <p className="font-mono text-sm wrap-anywhere">{filters.group}</p>
        )}
        {chart ? (
          <CrawlerActivity
            key={key}
            {...query}
            scope={filters}
            view={mode === 'revisits' ? 'revisits' : 'heatmap'}
            onOpenPage={(group) => openFlow({ family: filters.family, group })}
            readPage={({ page, pageSize, ...scope }, signal) =>
              query.request<CrawlerEventsResponse>(
                'bots',
                query.range,
                signal,
                {
                  ...scope,
                  view: 'events',
                  page: String(page),
                  pageSize: String(pageSize),
                }
              )
            }
            format={{
              time: beijingTime,
              status: statusLabel,
              proof: proofLabel,
              duration,
            }}
          />
        ) : (
          <CrawlerTimeline
            controls={controls}
            key={key}
            {...query}
            filters={filters}
            setFilters={setFilters}
            copyBase={
              inDetail && filters.group
                ? summaryData(filters.group, filters).text
                : undefined
            }
            preference={inDetail ? detailSource : flowSource}
            setPreference={inDetail ? setDetailSource : setFlowSource}
          />
        )}
      </div>
    );
  }

  function summaryData(group: string, filters: Filters) {
    const historicalGroup = sampleGroup(group);
    const breakdown = summarizePage(
      group,
      rows.filter((row) => row.pathGroup === historicalGroup)
    );
    const selected = summarizePage(
      group,
      breakdown.bots.filter(
        (row) => !filters.family || row.botFamily === filters.family
      )
    );
    const counts = m['admin.traffic.crawler.summary_counts']({
      requests: count(selected.requests),
      ok: count(selected.status2xx),
      notSuccess: count(selected.status3xx),
      client: count(selected.status4xx),
      server: count(selected.status5xx),
    });
    const window = m['admin.traffic.crawler.sample_window']({
      range: rangeLabels[query.range](),
      since: beijingTime(data?.samplesSince),
    });
    const text = [
      m['admin.traffic.crawler.summary_conditions']({
        site: new URL(envConfigs.app_url).host,
        path: isEventPath(group) ? group : emptyValue,
        family: isCrawlerFamily(filters.family)
          ? filters.family
          : m['admin.traffic.crawler.all_crawlers'](),
        status: filters.status ?? m['admin.traffic.crawler.all_statuses'](),
      }),
      ...(data?.since
        ? [
            m['admin.traffic.crawler.bounds']({
              since: beijingTime(data.since),
              samplesSince: beijingTime(data.samplesSince),
              refreshed: beijingTime(refreshed),
            }),
          ]
        : []),
      window,
      ...(historicalGroup && historicalGroup !== group
        ? [m['admin.traffic.crawler.legacy_group']({ path: historicalGroup })]
        : []),
      available && historicalGroup
        ? counts
        : m['admin.traffic.crawler.unavailable'](),
      m['admin.traffic.crawler.application'](),
    ].join('\n');
    return { breakdown, counts, window, text, historicalGroup };
  }

  function summary(
    group: string,
    filters: Filters,
    setFilters: (filters: Filters) => void
  ) {
    const { breakdown, counts, window, historicalGroup } = summaryData(
      group,
      filters
    );
    return (
      <div className="min-w-0 space-y-2 rounded-lg border p-3 text-sm">
        <p className="text-muted-foreground text-xs">{window}</p>
        <p className="font-medium">
          {m['admin.traffic.crawler.summary_hourly']()}
        </p>
        {historicalGroup && historicalGroup !== group && (
          <p className="text-muted-foreground text-xs">
            {m['admin.traffic.crawler.legacy_group']({ path: historicalGroup })}
          </p>
        )}
        <p>
          {available && historicalGroup
            ? counts
            : m['admin.traffic.crawler.unavailable']()}
        </p>
        {available && (
          <div className="flex min-w-0 flex-wrap gap-2">
            {breakdown.bots
              .filter((bot) => isCrawlerFamily(bot.botFamily))
              .map((bot) => (
                <Button
                  key={bot.botFamily}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-auto max-w-full wrap-anywhere whitespace-normal"
                  onClick={() =>
                    setFilters({
                      ...filters,
                      family: bot.botFamily,
                      group: undefined,
                    })
                  }
                >
                  {bot.botFamily} · {count(bot.requests)}
                </Button>
              ))}
          </div>
        )}
      </div>
    );
  }

  function renderTable(title: string, entries: Summary[]) {
    if (!entries.length)
      return (
        <p className="text-muted-foreground text-sm">
          {m['admin.traffic.crawler.none_match']()}
        </p>
      );
    return (
      <TrafficTable
        title={title}
        columns={[
          m['admin.traffic.crawler.path'](),
          'Googlebot',
          'Bingbot',
          'AI',
          m['admin.traffic.requests'](),
          m['admin.traffic.crawler.hour'](),
          '4xx',
          '5xx',
        ]}
        rows={entries.map((row) => ({
          key: row.path,
          cells: [
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto max-w-full p-0 text-left font-mono wrap-anywhere whitespace-normal"
              onClick={(event) =>
                open(event.currentTarget, { group: row.path, family })
              }
            >
              {row.path}
            </Button>,
            ...['googlebot', 'bingbot'].map((name) =>
              drill(
                row.bots
                  .filter((bot) => bot.botFamily === name)
                  .reduce((sum, bot) => sum + bot.requests, 0),
                row.path,
                name,
                { group: row.path, family: name }
              )
            ),
            <div className="flex flex-wrap gap-x-2">
              {row.bots
                .filter((bot) => bot.trafficClass === 'bot_ai')
                .map((bot) => (
                  <span
                    key={bot.botFamily}
                    className="max-w-full wrap-anywhere"
                  >
                    {bot.botFamily}{' '}
                    {drill(bot.requests, row.path, bot.botFamily, {
                      group: row.path,
                      family: bot.botFamily,
                    })}
                  </span>
                ))}
            </div>,
            row.requests
              ? drill(row.requests, row.path, m['admin.traffic.requests'](), {
                  group: row.path,
                  family,
                })
              : m['admin.traffic.crawler.missing'](),
            hourWindow(row.lastHour),
            drill(row.status4xx, row.path, '4xx', {
              group: row.path,
              family,
              status: '4xx',
            }),
            drill(row.status5xx, row.path, '5xx', {
              group: row.path,
              family,
              status: '5xx',
            }),
          ],
        }))}
      />
    );
  }

  function renderFamilies() {
    return (
      <TrafficTable
        title={m['admin.traffic.crawler.by_family']()}
        columns={[
          m['admin.traffic.bot_family'](),
          m['admin.traffic.type'](),
          m['admin.traffic.requests'](),
          ...statusBands,
          m['admin.traffic.v12.crawler.llms_hits'](),
          m['admin.traffic.crawler.hour'](),
        ]}
        rows={familyTotals
          .filter(({ bot }) => !family || bot.botFamily === family)
          .map(({ bot, category }) => {
            const pathRows = rows.filter(
              (row) =>
                row.botFamily === bot.botFamily && row.trafficClass === category
            );
            const summary = summarizePage(bot.botFamily, pathRows);
            const hits = pathRows.find(
              (row) => row.pathGroup === '/llms.txt'
            )?.requests;
            const complete =
              pathRows.length > 0 && summary.requests === bot.requests;
            return {
              key: JSON.stringify([category, bot.botFamily]),
              cells: [
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto max-w-full p-0 wrap-anywhere whitespace-normal"
                  disabled={!isCrawlerFamily(bot.botFamily)}
                  onClick={() => openFlow({ family: bot.botFamily })}
                >
                  {bot.botFamily || emptyValue}
                </Button>,
                <Badge variant="outline">{classLabels[category]()}</Badge>,
                bot.requests,
                bot.status2xx,
                bot.status3xx ?? (complete ? summary.status3xx : emptyValue),
                bot.status4xx,
                bot.status5xx,
                bot.llmsTxtHits ?? hits ?? (complete ? 0 : emptyValue),
                hourWindow(bot.lastHour ?? (complete ? summary.lastHour : '')),
              ],
            };
          })}
      />
    );
  }

  const secondaryErrors =
    filter === 'errors'
      ? [...discovery, ...otherPages].filter(
          (row) => row.errors > 0 && matching(row)
        )
      : [];

  return (
    <section className="min-w-0 space-y-4">
      <div
        data-crawler-toolbar
        data-traffic-context-toolbar
        className={toolbarRow}
      >
        <div
          data-crawler-views
          role="group"
          aria-label={m['admin.traffic.crawler.title']()}
          className="flex flex-wrap gap-1"
        >
          {(Object.keys(reportViews) as (keyof typeof reportViews)[]).map(
            (item) => (
              <Button
                key={item}
                type="button"
                size="sm"
                variant={view === item ? 'secondary' : 'outline'}
                aria-pressed={view === item}
                onClick={() => setView(item)}
                className="min-h-8 px-2"
              >
                {reportViews[item]()}
              </Button>
            )
          )}
        </div>
        <div className={toolbarControls}>
          {view === 'pages' && available && (
            <>
              <select
                className={toolbarSelect}
                aria-label={m['admin.traffic.bot_family']()}
                value={family ?? ''}
                onChange={(event) => {
                  const selected = event.target.value || undefined;
                  setFamily(selected);
                  setFlow((current) => ({ ...current, family: selected }));
                }}
              >
                <option value="">
                  {m['admin.traffic.crawler.all_crawlers']()}
                </option>
                {families.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
              <Input
                className="h-8 w-40 max-w-full"
                type="search"
                aria-label={m['admin.traffic.crawler.path_search']()}
                placeholder={m['admin.traffic.crawler.path_search']()}
                value={term}
                onChange={(event) => setTerm(event.target.value)}
              />
            </>
          )}
          {view === 'activity' && (
            <div
              role="group"
              aria-label={reportViews.activity()}
              className="flex flex-wrap gap-0.5"
            >
              {(
                Object.keys(activityViews) as (keyof typeof activityViews)[]
              ).map((item) => (
                <Button
                  key={item}
                  type="button"
                  size="sm"
                  className="px-2"
                  variant={activity === item ? 'secondary' : 'ghost'}
                  aria-label={activityViews[item]()}
                  aria-pressed={activity === item}
                  onClick={() => setActivity(item)}
                >
                  {activityLabels[item]()}
                </Button>
              ))}
            </div>
          )}
          {view === 'samples' ? (
            <div ref={setSampleToolbar} className="contents" />
          ) : (
            <span
              title={m['admin.geo.beijing']()}
              className="bg-muted text-muted-foreground rounded px-2 py-1 text-xs"
            >
              UTC+8
            </span>
          )}
        </div>
      </div>
      {query.range === '30d' && (
        <p className="text-muted-foreground text-sm">
          {m['admin.traffic.crawler.sample_limit']()}
        </p>
      )}
      {view === 'activity' && timeline(flow, setFlow, activity)}
      {view === 'samples' && (
        <>
          <SuspiciousNetworks
            data={data}
            failed={dataError}
            isDenied={query.isDenied}
          />
          <SampleVisits
            key={query.range}
            {...query}
            toolbarTarget={sampleToolbar}
          />
        </>
      )}
      {view === 'pages' && (
        <>
          <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            {cards.map(([key, label, value]) => (
              <Button
                key={key}
                type="button"
                variant={filter === key ? 'secondary' : 'outline'}
                aria-pressed={filter === key}
                disabled={!available}
                onClick={() => setFilter(filter === key ? undefined : key)}
                className="h-auto min-w-0 flex-col items-start gap-1 p-3 text-left whitespace-normal"
              >
                <span className="text-muted-foreground text-xs">{label}</span>
                <strong className="text-lg tabular-nums">
                  {available ? value : emptyValue}
                </strong>
              </Button>
            ))}
          </div>
          {available ? (
            <>
              {renderTable(m['admin.traffic.crawler.radar.matrix'](), [
                ...(filter === 'discovery' ? [] : priority),
                ...(filter === undefined || filter === 'discovery'
                  ? discovery.filter(matching)
                  : []),
                ...(filter === undefined
                  ? otherPages.filter(matching)
                  : secondaryErrors),
              ])}
              {renderFamilies()}
            </>
          ) : (
            (data || dataError) && (
              <p role="status" className="text-muted-foreground text-sm">
                {m['admin.traffic.crawler.unavailable']()}
              </p>
            )
          )}
        </>
      )}
      <Sheet
        open={!!detail}
        onOpenChange={(next) => {
          if (!next) setDetail(undefined);
        }}
      >
        <SheetContent
          side="right"
          showCloseButton={false}
          finalFocus={opener}
          className="max-w-full overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
        >
          <SheetHeader className="gap-1 border-b">
            <SheetTitle>{m['admin.traffic.crawler.detail']()}</SheetTitle>
            <SheetDescription>
              {m['admin.traffic.crawler.range_label']({
                range: rangeLabels[query.range](),
              })}{' '}
              · {m['admin.traffic.crawler.application']()}
            </SheetDescription>
            {query.range === '30d' && (
              <p className="text-muted-foreground text-xs">
                {m['admin.traffic.crawler.sample_limit']()}
              </p>
            )}
            <SheetClose
              render={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-2 self-start"
                />
              }
            >
              {m['admin.traffic.crawler.close']()}
            </SheetClose>
          </SheetHeader>
          {detail && (
            <div className="min-w-0 space-y-4 px-4 pb-4">
              {group && summary(group, detail, setDetail)}
              {timeline(detail, setDetail, 'detail')}
              {humanGroup && (
                <HumanContext key={humanGroup} group={humanGroup} {...query} />
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}

type FamilySummary =
  | TrafficBotsResponse['searchBots'][number]
  | TrafficBotsResponse['previewAndTools'][number];
function familyRows(data: TrafficBotsResponse | undefined) {
  const groups: [TrafficClass, FamilySummary[] | undefined][] = [
    ['bot_search', data?.searchBots],
    ['bot_ai', data?.aiBots],
    ['bot_preview', data?.previewAndTools],
    ['bot_automated', data?.automatedThreats],
  ];
  return groups.flatMap(([category, bots]) =>
    (bots ?? []).map((bot) => ({ category, bot }))
  );
}

function shortenHash(hash: string) {
  return hash.length > 16
    ? `${hash.slice(0, 8)}…${hash.slice(-6)}`
    : hash || emptyValue;
}

function SuspiciousNetworks({
  data,
  failed,
  isDenied,
}: {
  data?: TrafficBotsResponse;
  failed: boolean;
  isDenied: QueryProps['isDenied'];
}) {
  const [target, setTarget] = useState<string>();
  const client = useQueryClient();
  const restriction = useMutation({
    mutationFn: (networkHash: string) =>
      apiPatch('/api/admin/guest', { id: 'ip:' + networkHash, hours: 24 }),
    onSuccess: () => {
      setTarget(undefined);
      toast.success(m['admin.traffic.restrict_success']());
      void client.invalidateQueries({ queryKey: ['admin-guest'] });
    },
  });
  if (!data || failed) {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {failed
          ? m['admin.traffic.crawler.unavailable']()
          : m['admin.traffic.loading']()}
      </p>
    );
  }
  return (
    <>
      <TrafficTable
        title={m['admin.traffic.suspicious_networks']()}
        columns={[
          m['admin.traffic.network'](),
          m['admin.traffic.type'](),
          m['admin.traffic.requests'](),
          m['admin.traffic.average_score'](),
          m['admin.traffic.max_score'](),
          'ASN',
          m['admin.traffic.country'](),
          m['admin.traffic.reasons'](),
          m['admin.traffic.last_seen'](),
          m['admin.traffic.action'](),
        ]}
        rows={data.suspiciousNetworks.map((network) => ({
          key: network.networkHash,
          cells: [
            <code>{shortenHash(network.networkHash)}</code>,
            classLabels[network.trafficClass](),
            network.requests,
            Math.round(network.avgScore * 10) / 10,
            network.maxScore,
            network.asn || emptyValue,
            network.country || emptyValue,
            <ReasonBadges reasons={network.topReasons} />,
            beijingTime(network.lastSeen),
            <Button
              size="sm"
              variant="outline"
              disabled={
                !/^[a-f0-9]{64}$/.test(network.networkHash) ||
                restriction.isPending
              }
              onClick={() => {
                restriction.reset();
                setTarget(network.networkHash);
              }}
            >
              {m['admin.traffic.restrict']()}
            </Button>,
          ],
        }))}
      />
      <Dialog
        open={!!target}
        onOpenChange={(open) =>
          !open && !restriction.isPending && setTarget(undefined)
        }
      >
        <DialogContent>
          <DialogHeader className="pr-7">
            <DialogTitle>{m['admin.traffic.restrict']()}</DialogTitle>
            <DialogDescription>
              {m['admin.traffic.restrict_confirm']({
                network: shortenHash(target ?? ''),
              })}
            </DialogDescription>
          </DialogHeader>
          {restriction.isError && (
            <p role="alert" className="text-destructive text-sm">
              {isDenied(restriction.error)
                ? m['admin.traffic.restrict_denied']()
                : m['admin.traffic.restrict_error']()}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={restriction.isPending}
              onClick={() => setTarget(undefined)}
            >
              {m['guest.admin.cancel']()}
            </Button>
            <Button
              variant="destructive"
              disabled={!target || restriction.isPending}
              onClick={() =>
                target &&
                /^[a-f0-9]{64}$/.test(target) &&
                restriction.mutate(target)
              }
            >
              {restriction.isPending
                ? m['admin.traffic.restrict_saving']()
                : m['admin.traffic.restrict_action']()}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const dwellLabels: Record<string, () => string> = {
  none: m['admin.traffic.dwell.none'],
  under_3s: m['admin.traffic.dwell.under_3s'],
  '3_15s': m['admin.traffic.dwell.3_15s'],
  '15_60s': m['admin.traffic.dwell.15_60s'],
  over_60s: m['admin.traffic.dwell.over_60s'],
};

function SamplesTable({
  data,
  setPage,
}: {
  data: TrafficSamplesResponse;
  setPage: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return (
    <>
      <TrafficTable
        title={m['admin.traffic.tab_samples']()}
        columns={[
          m['admin.traffic.sample_path'](),
          m['admin.traffic.v12.crawler.http_status'](),
          m['admin.traffic.type'](),
          m['admin.traffic.score'](),
          m['admin.traffic.reasons'](),
          'ASN',
          m['admin.traffic.country'](),
          m['admin.traffic.js_verified'](),
          m['admin.traffic.dwell'](),
          m['admin.traffic.network'](),
          m['admin.traffic.time'](),
        ]}
        rows={data.items.map((item) => ({
          key: item.id,
          cells: [
            <div className="max-w-64 wrap-anywhere whitespace-normal">
              <code>{item.path || emptyValue}</code>
              <div className="text-muted-foreground text-xs">
                {item.pathGroup || emptyValue}
              </div>
            </div>,
            item.statusCode,
            <div>
              {classLabels[item.trafficClass]()}
              {item.botFamily && (
                <div className="text-muted-foreground text-xs">
                  {item.botFamily}
                </div>
              )}
            </div>,
            <Badge
              variant={
                item.trafficClass === 'bot_automated'
                  ? 'destructive'
                  : 'secondary'
              }
            >
              {count(item.score)}
            </Badge>,
            <ReasonBadges reasons={item.reasons} />,
            item.asn || emptyValue,
            item.country || emptyValue,
            <Badge variant={item.jsVerified ? 'default' : 'outline'}>
              {item.jsVerified
                ? m['admin.traffic.verified']()
                : m['admin.traffic.unverified']()}
            </Badge>,
            Object.hasOwn(dwellLabels, item.dwellBucket)
              ? dwellLabels[item.dwellBucket]()
              : item.dwellBucket || emptyValue,
            <code>{shortenHash(item.networkHash)}</code>,
            beijingTime(item.createdAt),
          ],
        }))}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs" role="status">
          {m['admin.traffic.pagination']({
            page: count(data.page),
            pages: count(totalPages),
            count: count(data.total),
          })}
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={m['admin.traffic.previous']()}
            disabled={data.page <= 1}
            onClick={() => setPage(data.page - 1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={m['admin.traffic.next']()}
            disabled={data.page >= totalPages}
            onClick={() => setPage(data.page + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
    </>
  );
}

function SampleVisits({
  range,
  refresh,
  request,
  queryPrefix,
  isDenied,
  toolbarTarget,
}: QueryProps & { toolbarTarget: HTMLElement | null }) {
  const [trafficClass, setTrafficClass] = useState<string>();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: [
      queryPrefix,
      'samples',
      range,
      trafficClass,
      search,
      page,
      refresh,
    ],
    queryFn: ({ signal }) =>
      request<TrafficSamplesResponse>('samples', range, signal, {
        trafficClass,
        search: search || undefined,
        page: String(page),
        pageSize: '25',
      }),
    retry: false,
  });
  return (
    <section className="min-w-0 space-y-3">
      <TrafficToolControls target={toolbarTarget}>
        <form
          className={toolbarControls}
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(
              String(
                new FormData(event.currentTarget).get('search') ?? ''
              ).trim()
            );
            setPage(1);
          }}
        >
          <select
            className={toolbarSelect}
            aria-label={m['admin.traffic.type']()}
            value={trafficClass ?? ''}
            onChange={(event) => {
              setTrafficClass(event.target.value || undefined);
              setPage(1);
            }}
          >
            <option value="">{m['admin.traffic.type']()}</option>
            {Object.entries(classLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label()}
              </option>
            ))}
          </select>
          <Input
            name="search"
            className="h-8 w-44 max-w-full"
            aria-label={m['admin.traffic.sample_search']()}
            type="search"
            maxLength={500}
            placeholder={m['admin.traffic.sample_placeholder']()}
          />
          <Button variant="outline" size="sm" type="submit">
            {m['admin.traffic.apply']()}
          </Button>
        </form>
      </TrafficToolControls>
      <QueryResult
        error={query.error}
        failed={query.isError}
        denied={isDenied}
        retry={() => void query.refetch()}
      >
        {query.data && <SamplesTable data={query.data} setPage={setPage} />}
      </QueryResult>
    </section>
  );
}
