import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  useIsFetching,
  useQuery,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import { RefreshCw } from 'lucide-react';

import { ApiError, apiGet } from '@/lib/api-client';
import type { Channel } from '@/lib/traffic-channels';
import type { TrafficPagesResponse } from '@/lib/traffic-pages';
import {
  trafficRanges,
  type TrafficBotsResponse,
  type TrafficFunnelResponse,
  type TrafficOverviewResponse,
  type TrafficRange,
} from '@/lib/traffic-types';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { CrawlerReport } from './-crawler-report';
import { GeoReportPanel } from './-geo-report';
import {
  count,
  EmptyTraffic,
  emptyValue,
  ratio,
  TrafficTable,
} from './-traffic-charts';
import { TrafficConnections } from './-traffic-connections';
import { TrafficGa } from './-traffic-ga';
import { TrafficGrowthTimeline } from './-traffic-growth-timeline';
import { TrafficMoney } from './-traffic-money';
import { TrafficOverview } from './-traffic-overview';
import { TrafficPageDetail } from './-traffic-page-detail';
import {
  PagesTable,
  publicPagePath,
  publicReportGroup,
  ScopeSelect,
  SourceTable,
} from './-traffic-pages';
import { TrafficSearchOverview } from './-traffic-search';
import { SourceName } from './-traffic-source';
import { TodayComparison } from './-traffic-today';
import {
  rangeLabels,
  toolbarControls,
  toolbarRow,
  TrafficPeriod,
  TrafficToolRow,
} from './-traffic-toolbar';

export const Route = createFileRoute('/admin/traffic')({
  component: TrafficPage,
});

type FunnelFilters = { source?: string; country?: string; pathGroup?: string };
const endpoint = '/api/admin/analytics/traffic';
const queryPrefix = 'admin-traffic';

function getTraffic<T>(
  name: 'overview' | 'bots' | 'samples' | 'funnel',
  range: TrafficRange,
  signal: AbortSignal,
  options: Record<string, string | undefined> = {}
) {
  const params = new URLSearchParams({ range });
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) params.set(key, value);
  }
  return apiGet<T>(`${endpoint}/${name}?${params}`, { signal });
}

function isDenied(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.httpStatus === 403 ||
      error.httpStatus === 401 ||
      [
        'Forbidden',
        'Unauthorized',
        'Invalid or expired admin API key',
      ].includes(error.message))
  );
}

function QueryContent<T>({
  query,
  children,
}: {
  query: {
    data: T | undefined;
    isError: boolean;
    error: Error | null;
    refetch: () => unknown;
  };
  children: (data: T) => ReactNode;
}) {
  return (
    <>
      {query.isError && (
        <div
          role="alert"
          className="border-destructive/30 text-destructive mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
        >
          {isDenied(query.error)
            ? m['admin.traffic.read_denied']()
            : m['admin.traffic.load_error']()}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
          >
            {m['admin.traffic.retry']()}
          </Button>
        </div>
      )}
      {query.data && !query.isError
        ? children(query.data)
        : !query.isError && (
            <div
              role="status"
              className="text-muted-foreground flex items-center gap-2 py-6 text-sm"
            >
              <RefreshCw className="size-4 animate-spin" aria-hidden="true" />
              {m['admin.traffic.loading']()}
            </div>
          )}
    </>
  );
}

function TrafficKpis({ data }: { data: TrafficOverviewResponse }) {
  const t = data.totals;
  const share = (n: number) =>
    m['admin.traffic.center.share']({ rate: ratio(n, t.requests) });
  const automated = t.botPreview + t.botAutomated + t.suspectedBot;
  const metrics = [
    [
      m['admin.traffic.requests'](),
      t.requests,
      m['admin.traffic.basis.requests'](),
    ],
    [m['admin.traffic.humans'](), t.humanTotal, share(t.humanTotal)],
    [
      m['admin.traffic.center.engaged'](),
      t.humanEngaged,
      m['admin.traffic.engaged_share']({
        rate: ratio(t.humanEngaged, t.humanTotal),
      }),
    ],
    [m['admin.traffic.class.bot_search'](), t.botSearch, share(t.botSearch)],
    [m['admin.traffic.class.bot_ai'](), t.botAi, share(t.botAi)],
    [m['admin.traffic.basis.other'](), automated, share(automated)],
  ] as const;
  return (
    <section
      data-v11-kpis
      className="bg-card min-w-0 overflow-hidden rounded-xl border"
    >
      <div className="grid grid-cols-2 gap-y-3 py-4 sm:grid-cols-3 xl:grid-cols-6">
        {metrics.map(([label, value, hint]) => (
          <div
            key={label}
            className="min-w-0 border-l px-4 py-0.5 first:border-l-0 max-sm:odd:border-l-0 sm:max-xl:[&:nth-child(4)]:border-l-0"
          >
            <p className="text-muted-foreground text-xs">{label}</p>
            <p className="my-1 text-[1.65rem] leading-tight font-semibold tracking-tight wrap-anywhere tabular-nums">
              {count(value)}
            </p>
            {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
          </div>
        ))}
      </div>
      <TodayComparison data={data} />
    </section>
  );
}

const filterFields = [
  ['source', m['admin.traffic.source']],
  ['country', m['admin.traffic.country']],
  ['pathGroup', m['admin.traffic.landing']],
] as const;

function FunnelFiltersForm({
  filters,
  apply,
}: {
  filters: FunnelFilters;
  apply: (filters: FunnelFilters) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const next: FunnelFilters = {};
    for (const [key] of filterFields) {
      const value = String(values.get(key) ?? '').trim();
      if (value) next[key] = value;
    }
    apply(next);
  }
  return (
    <form onSubmit={submit} className={toolbarControls}>
      {filterFields.map(([key, label]) => (
        <Input
          key={key}
          className="h-8 w-24 min-w-0 sm:w-28"
          name={key}
          aria-label={
            key === 'country' ? m['admin.traffic.shell.country']() : label()
          }
          placeholder={
            key === 'country' ? m['admin.traffic.shell.country']() : label()
          }
          defaultValue={filters[key]}
          maxLength={500}
        />
      ))}
      <Button type="submit" variant="outline">
        {m['admin.traffic.apply']()}
      </Button>
      {Object.keys(filters).length > 0 && (
        <Button type="button" variant="ghost" onClick={() => apply({})}>
          {m['admin.analytics.clear_filters']()}
        </Button>
      )}
    </form>
  );
}

function FunnelPanel({
  filters,
  data,
  filterBy,
}: {
  data: TrafficFunnelResponse;
  filters: FunnelFilters;
  filterBy: (key: 'source' | 'pathGroup', value: string) => void;
}) {
  const steps = data.steps;
  const scoped = Boolean(filters.pathGroup);
  const trialsUnavailable =
    scoped || filters.source !== undefined || filters.country !== undefined;
  const unavailable = (index: number) =>
    index === 3 ? trialsUnavailable : index > 3 && scoped;
  const visitors = m['admin.traffic.human_visitors']();
  const engaged = m['admin.traffic.engaged']();
  const signups = m['admin.analytics.signups']();
  const paid = m['admin.analytics.paid']();
  const engagementRate = m['admin.traffic.engagement_rate']();
  const stages = [
    [m['admin.traffic.requests'](), steps.totalRequests],
    [visitors, steps.humanVisitors],
    [engaged, steps.humanEngaged],
    [m['admin.traffic.guest_trials'](), steps.guestTrials],
    [signups, steps.signups],
    [m['admin.analytics.checkouts'](), steps.checkouts],
    [paid, steps.paid],
  ] as const;
  function filterButton(key: 'source' | 'pathGroup', value: string) {
    return (
      <button
        type="button"
        title={value}
        className="text-primary max-w-full truncate text-left underline-offset-4 hover:underline"
        onClick={() => filterBy(key, value)}
      >
        {key === 'source' ? <SourceName host={value} /> : value || emptyValue}
      </button>
    );
  }
  return (
    <div className="space-y-4">
      <Card size="sm">
        <CardHeader>
          <CardTitle>{m['admin.traffic.tab_funnel']()}</CardTitle>
        </CardHeader>
        <CardContent>
          {stages.some(([, value], i) => !unavailable(i) && value > 0) ? (
            <ol className="grid grid-cols-2 gap-2 md:grid-cols-4 2xl:grid-cols-7">
              {stages.map(([label, value], index) => (
                <li
                  key={label}
                  className="bg-muted/50 min-w-0 space-y-1 rounded-lg p-3"
                >
                  <div className="text-muted-foreground text-xs">{label}</div>
                  <div className="text-lg font-semibold wrap-anywhere tabular-nums">
                    {unavailable(index) ? emptyValue : count(value)}
                  </div>
                  {index > 0 &&
                    !unavailable(index) &&
                    !unavailable(index - 1) && (
                      <p className="text-muted-foreground text-xs">
                        {m['admin.traffic.from_previous']({
                          rate: ratio(value, stages[index - 1][1]),
                        })}
                      </p>
                    )}
                </li>
              ))}
            </ol>
          ) : (
            <EmptyTraffic />
          )}
        </CardContent>
      </Card>
      <TrafficTable
        numeric={[1, 2, 3, 4, 5, 6]}
        title={m['admin.traffic.funnel_sources']()}
        columns={[
          m['admin.traffic.source'](),
          visitors,
          engaged,
          engagementRate,
          signups,
          paid,
          m['admin.traffic.signup_paid_rate'](),
        ]}
        rows={data.bySource.map((row) => ({
          key: row.source,
          cells: [
            filterButton('source', row.source),
            row.humanVisitors,
            row.humanEngaged,
            ratio(row.humanEngaged, row.humanVisitors),
            scoped ? emptyValue : row.signups,
            scoped ? emptyValue : row.paid,
            scoped ? emptyValue : ratio(row.paid, row.signups),
          ],
        }))}
      />
      <TrafficTable
        numeric={[1, 2, 3]}
        title={m['admin.traffic.funnel_landing']()}
        columns={[
          m['admin.traffic.landing'](),
          visitors,
          engaged,
          engagementRate,
        ]}
        rows={data.byLanding.map((row) => ({
          key: row.pathGroup,
          cells: [
            filterButton('pathGroup', row.pathGroup),
            row.humanVisitors,
            row.humanEngaged,
            ratio(row.humanEngaged, row.humanVisitors),
          ],
        }))}
      />
    </div>
  );
}

const reports = {
  overview: m['admin.traffic.shell.overview'],
  pages: m['admin.traffic.shell.pages'],
  search: m['admin.traffic.shell.search'],
  crawlers: m['admin.traffic.shell.crawlers'],
  conversion: m['admin.traffic.shell.conversion'],
};

const pageViews = {
  all: m['admin.traffic.shell.allPages'],
  sources: m['admin.traffic.shell.sources'],
  detail: m['admin.traffic.shell.pageDetail'],
};

const searchViews = {
  ...(capabilities.googleTrafficSync
    ? { gsc: m['admin.traffic.shell.gsc'] }
    : {}),
  crawl: m['admin.traffic.shell.geoCrawl'],
  referrals: m['admin.traffic.shell.geoReferrals'],
};

const conversionViews = {
  funnel: m['admin.traffic.center.funnel'],
  ...(capabilities.googleTrafficSync
    ? { ga: m['admin.traffic.shell.ga'] }
    : {}),
  ...(capabilities.billing ? { money: m['admin.traffic.money.title'] } : {}),
};

const connectionLabels = {
  missing: m['admin.traffic.connections.missing'],
  ready: m['admin.traffic.connections.ready'],
  connected: m['admin.traffic.connections.connected'],
  external: m['admin.traffic.connections.external'],
  reauthorize: m['admin.traffic.connections.expired'],
  invalid: m['admin.traffic.connections.invalid'],
} as const;

type TrafficTab = keyof typeof reports;
const reportNotes = {
  overview: m['admin.traffic.basis.overview'],
  pages: m['admin.traffic.basis.pages'],
  search: capabilities.googleTrafficSync
    ? m['admin.traffic.basis.searchGoogle']
    : m['admin.traffic.basis.search'],
  crawlers: m['admin.traffic.basis.crawlers'],
  conversion: m['admin.traffic.basis.conversion'],
} satisfies Record<TrafficTab, () => string>;
type ConnectionStates = Record<'gsc' | 'ga4', keyof typeof connectionLabels>;
const connectionKey = ['traffic-google-connections'] as const;

function ConnectionIndicators() {
  const client = useQueryClient();
  const states = useSyncExternalStore(
    client.getQueryCache().subscribe,
    () => client.getQueryData<ConnectionStates>(connectionKey),
    () => undefined
  );
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {(['gsc', 'ga4'] as const).map((provider) => {
        const state = states?.[provider];
        const label = state
          ? connectionLabels[state]()
          : m['admin.traffic.shell.unknownConnection']();
        const providerName = provider.toUpperCase();
        return (
          <span
            key={provider}
            title={label}
            className="flex items-center gap-1 text-xs"
          >
            <span
              aria-hidden="true"
              className={cn(
                'bg-muted-foreground/50 size-2 rounded-full',
                (state === 'connected' || state === 'external') &&
                  'bg-emerald-600',
                (state === 'invalid' || state === 'reauthorize') &&
                  'bg-amber-600'
              )}
            />
            {providerName}
            <span className="sr-only"> {label}</span>
          </span>
        );
      })}
    </span>
  );
}

function ReportTabs({
  labels,
  name,
  primary = false,
}: {
  labels: Record<string, () => string>;
  name: string;
  primary?: boolean;
}) {
  return (
    <TabsList
      aria-label={name}
      data-traffic-tabs={primary ? '' : undefined}
      variant={primary ? 'line' : 'default'}
      className={cn(
        'max-w-full flex-wrap justify-start gap-0.5 group-data-horizontal/tabs:h-auto',
        primary && 'pb-1'
      )}
    >
      {Object.entries(labels).map(([value, label]) => (
        <TabsTrigger
          key={value}
          value={value}
          className={cn(
            'h-auto min-h-8 flex-none px-2 whitespace-normal transition-none data-active:font-semibold',
            primary &&
              'after:bg-sky-600 after:transition-none data-active:text-sky-800 max-sm:px-1 max-sm:text-xs dark:data-active:text-sky-300'
          )}
        >
          {label()}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}

function SearchTabPanel({
  onOpenPage,
}: {
  onOpenPage: (path: string) => void;
}) {
  const [view, setView] = useState<keyof typeof searchViews>(
    capabilities.googleTrafficSync ? 'gsc' : 'crawl'
  );
  return (
    <Tabs
      value={view}
      onValueChange={(value) => setView(value as typeof view)}
      className="min-w-0 flex-col gap-3"
    >
      <TrafficToolRow
        navigation={<ReportTabs labels={searchViews} name={reports.search()} />}
      >
        {(target) => (
          <TabsContent value={view} className="min-w-0">
            {view === 'gsc' ? (
              <TrafficSearchOverview
                onOpenPage={onOpenPage}
                toolbarTarget={target}
              />
            ) : (
              <GeoReportPanel
                isDenied={isDenied}
                section={view}
                toolbarTarget={target}
              />
            )}
          </TabsContent>
        )}
      </TrafficToolRow>
    </Tabs>
  );
}

function TrafficPage() {
  const [range, setRange] = useState<TrafficRange>('7d');
  // Ninety days is a growth-only view. Keep the last common range for the other reports.
  const [extended, setExtended] = useState(false);
  const [tab, setTab] = useState<TrafficTab>('overview');
  const [pagesView, setPagesView] = useState<keyof typeof pageViews>('all');
  const [conversionView, setConversionView] = useState('funnel');
  const [selectedPage, setSelectedPage] = useState('/');
  const [sourceFilter, setSourceFilter] = useState<Channel>();
  const [gaGroup, setGaGroup] = useState<string>();
  const [filters, setFilters] = useState<FunnelFilters>({});
  const [crawlerRefresh, setCrawlerRefresh] = useState(0);
  const [pageRefresh, setPageRefresh] = useState(0);
  const [overviewRefresh, setOverviewRefresh] = useState(0);
  const [connections, setConnections] = useState(false);
  const pagesPanel = useRef<HTMLDivElement>(null);
  const client = useQueryClient();

  useEffect(() => {
    const outcome = new URLSearchParams(window.location.search).get(
      'connection'
    );
    if (outcome === 'success' || outcome === 'error') setConnections(true);
  }, []);

  function openPages(
    view: keyof typeof pageViews,
    path = '',
    channel?: Channel
  ) {
    if (!publicReportGroup(path)) setExtended(false);
    setPagesView(view);
    if (path) setSelectedPage(path);
    setSourceFilter(channel);
    setTab('pages');
    requestAnimationFrame(() =>
      pagesPanel.current
        ?.querySelector<HTMLElement>(
          path ? '[data-page-detail-heading]' : '[data-traffic-page-list]'
        )
        ?.focus()
    );
  }

  function openPage(path: string) {
    if (publicPagePath(path)) openPages('detail', path);
  }

  const isOverview = tab === 'overview' && !extended;
  const isCrawler = tab === 'crawlers';
  const isFunnel = tab === 'conversion' && conversionView === 'funnel';
  const isGa = tab === 'conversion' && conversionView === 'ga';
  const isMoney = tab === 'conversion' && conversionView === 'money';
  const path = tab === 'pages' && pagesView === 'detail' ? selectedPage : '';
  const usePages = tab === 'pages' && !path;
  const supportsHistory =
    tab === 'overview' || Boolean(publicReportGroup(path));
  const growthRange = extended && supportsHistory ? '90d' : range;

  const overview = useQuery({
    queryKey: [queryPrefix, 'overview', range],
    queryFn: ({ signal }) =>
      getTraffic<TrafficOverviewResponse>('overview', range, signal),
    enabled: isOverview || isCrawler,
    retry: false,
  });
  const bots = useQuery({
    queryKey: [queryPrefix, 'bots', range],
    queryFn: ({ signal }) =>
      getTraffic<TrafficBotsResponse>('bots', range, signal),
    enabled: isCrawler,
    retry: false,
  });
  const pages = useQuery({
    queryKey: [queryPrefix, 'pages', range],
    queryFn: ({ signal }) =>
      getTraffic<TrafficPagesResponse>('overview', range, signal, {
        view: 'pages',
      }),
    enabled: usePages,
    retry: false,
  });
  const funnel = useQuery({
    queryKey: [queryPrefix, 'funnel', range, filters],
    queryFn: ({ signal }) =>
      getTraffic<TrafficFunnelResponse>('funnel', range, signal, filters),
    enabled: isFunnel,
    retry: false,
  });

  function isSecondaryQuery(key: QueryKey) {
    if (isGa || path) {
      if (key[0] === 'admin-traffic-ga') {
        return (
          (key[1] === range && key[2] === (path || gaGroup)) ||
          (isGa && gaGroup === undefined && key[1] === 'history')
        );
      }
    }
    if ((isMoney || path) && key[0] === 'admin-payment-attribution') {
      return key[1] === range && key[2] === (path || undefined);
    }
    return (
      Boolean(path) &&
      ((key[0] === 'traffic-search-console' && key[1] === path) ||
        (key[0] === queryPrefix &&
          key[1] === 'observations' &&
          key[2] === range &&
          key[3] === path))
    );
  }

  const growthLoading = useIsFetching({
    queryKey: ['admin-traffic-growth'],
    type: 'active',
  });
  const secondaryLoading = useIsFetching({
    predicate: (query) => query.isActive() && isSecondaryQuery(query.queryKey),
  });
  const refreshing =
    ((isOverview || isCrawler) && overview.isFetching) ||
    (usePages && pages.isFetching) ||
    (isFunnel && funnel.isFetching) ||
    (isCrawler && bots.isFetching) ||
    secondaryLoading > 0 ||
    growthLoading > 0;

  function refresh() {
    if (isOverview || isCrawler) void overview.refetch();
    if (usePages) void pages.refetch();
    if (isFunnel) void funnel.refetch();
    if (isCrawler) {
      void bots.refetch();
      setCrawlerRefresh((value) => value + 1);
    }
    if (tab === 'overview') setOverviewRefresh((value) => value + 1);
    if (path) setPageRefresh((value) => value + 1);
    if (path || isGa || isMoney) {
      void client.refetchQueries({
        type: 'active',
        predicate: (query) =>
          isSecondaryQuery(query.queryKey) &&
          query.queryKey[1] !== 'observations',
      });
    }
  }

  // Reset pinned crawler snapshots and selected growth buckets when UTC rolls over.
  const refreshDay = useEffectEvent(refresh);
  useEffect(() => {
    if (growthRange !== 'today') return;
    const day = 86_400_000;
    let current = Math.floor(Date.now() / day);
    let timer: number;
    function checkDay() {
      window.clearTimeout(timer);
      const now = Date.now();
      const next = Math.floor(now / day);
      if (next !== current) {
        current = next;
        refreshDay();
      }
      timer = window.setTimeout(checkDay, (next + 1) * day - now + 100);
    }
    checkDay();
    document.addEventListener('visibilitychange', checkDay);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkDay);
    };
  }, [growthRange]);

  const periodQuery = isCrawler
    ? bots
    : isOverview
      ? overview
      : isFunnel
        ? funnel
        : usePages
          ? pages
          : undefined;
  const paymentSince = useSyncExternalStore(
    client.getQueryCache().subscribe,
    () => {
      if (!isMoney) return;
      const report = client.getQueryState<{ from: string }>([
        'admin-payment-attribution',
        range,
      ]);
      return report?.status === 'success' ? report.data?.from : undefined;
    },
    () => undefined
  );
  const since = isMoney
    ? paymentSince
    : periodQuery?.isError
      ? undefined
      : periodQuery?.data?.since;
  const rangeControls = (
    <div className="flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1.5">
      <div
        className="bg-muted flex max-w-full rounded-lg p-0.5"
        role="group"
        aria-label={m['admin.traffic.range']()}
      >
        {trafficRanges.map((value) => (
          <Button
            key={value}
            className="h-8 min-h-0 px-1.5 text-xs sm:px-2 sm:text-sm"
            type="button"
            size="sm"
            variant={value === growthRange ? 'outline' : 'ghost'}
            aria-pressed={value === growthRange}
            onClick={() => {
              setExtended(false);
              setRange(value);
            }}
          >
            {rangeLabels[value]()}
          </Button>
        ))}
        {supportsHistory && (
          <Button
            type="button"
            size="sm"
            variant={extended ? 'outline' : 'ghost'}
            aria-pressed={extended}
            className="h-8 min-h-0 px-1.5 text-xs sm:px-2 sm:text-sm"
            onClick={() => setExtended(true)}
          >
            {m['admin.traffic.growth.extendedRange']()}
          </Button>
        )}
      </div>
      <Button
        type="button"
        size="sm"
        className="h-8 min-h-0 max-sm:w-8 max-sm:px-0"
        title={m['admin.analytics.refresh']()}
        variant="outline"
        disabled={refreshing}
        onClick={refresh}
      >
        <RefreshCw
          aria-hidden
          className={cn('size-4', refreshing && 'animate-spin')}
        />
        <span className="max-sm:sr-only">{m['admin.analytics.refresh']()}</span>
      </Button>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-[1280px] min-w-0 space-y-3 px-3 py-4 tabular-nums sm:px-7 sm:py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          {m['admin.traffic.shell.title']()}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {capabilities.googleTrafficSync && (
            <>
              <ConnectionIndicators />
              <Button
                type="button"
                variant="outline"
                aria-expanded={connections}
                aria-controls="traffic-connections"
                onClick={() => setConnections((value) => !value)}
              >
                {m['admin.traffic.connectionsButton']()}
              </Button>
            </>
          )}
        </div>
      </header>
      <div id="traffic-connections" hidden={!connections}>
        {capabilities.googleTrafficSync && connections && (
          <TrafficConnections />
        )}
      </div>
      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (value === tab) return;
          setExtended(false);
          if (tab === 'conversion') setConversionView('funnel');
          if (value === 'pages') {
            setPagesView('all');
            setSourceFilter(undefined);
          }
          setTab(value as TrafficTab);
        }}
        className="min-w-0 flex-col gap-4"
      >
        <div
          data-traffic-toolbar
          className={cn(toolbarRow, 'min-h-10 border-b pb-1')}
        >
          <ReportTabs
            labels={reports}
            name={m['admin.traffic.nav']()}
            primary
          />
          {tab !== 'search' && (
            <div className="ml-auto max-w-full">{rangeControls}</div>
          )}
        </div>
        {!path && !extended && !isGa && !isMoney && (
          <p
            className="text-muted-foreground text-xs leading-relaxed"
            data-traffic-basis
          >
            {range === 'today' &&
              tab !== 'search' &&
              m['admin.traffic.todayBasis']() + ' '}
            {reportNotes[tab]()}
          </p>
        )}
        <TabsContent value="overview" className="min-w-0 space-y-4">
          {!extended && (
            <QueryContent query={overview}>
              {(data) => <TrafficKpis data={data} />}
            </QueryContent>
          )}
          <TrafficGrowthTimeline
            comparison={
              overview.isError ? undefined : overview.data?.todayComparison
            }
            range={growthRange}
            onOpenPage={openPage}
            refreshKey={overviewRefresh}
          />
          {!extended && overview.data && !overview.isError && (
            <TrafficOverview
              data={overview.data}
              choose={openPage}
              allPages={() => openPages('all')}
              openSources={(channel) => openPages('sources', '', channel)}
            />
          )}
        </TabsContent>
        <TabsContent value="pages" className="min-w-0">
          <div ref={pagesPanel} className="min-w-0">
            <Tabs
              value={pagesView}
              onValueChange={(value) => {
                setExtended(false);
                setPagesView(value as keyof typeof pageViews);
              }}
              className="min-w-0 flex-col gap-3"
            >
              <TrafficToolRow
                navigation={
                  <ReportTabs labels={pageViews} name={reports.pages()} />
                }
                after={<TrafficPeriod since={since} />}
              >
                {(target) => (
                  <>
                    <TabsContent value="all" className="min-w-0">
                      <div
                        data-traffic-page-list
                        tabIndex={-1}
                        className="min-w-0 outline-none"
                      >
                        <QueryContent query={pages}>
                          {(data) => (
                            <PagesTable
                              data={data}
                              choose={openPage}
                              toolbarTarget={target}
                            />
                          )}
                        </QueryContent>
                      </div>
                    </TabsContent>
                    <TabsContent value="sources" className="min-w-0">
                      <div
                        data-traffic-page-list
                        tabIndex={-1}
                        className="min-w-0 outline-none"
                      >
                        <QueryContent query={pages}>
                          {(data) => (
                            <SourceTable
                              key={sourceFilter ?? 'all'}
                              data={data}
                              initialChannel={sourceFilter}
                              toolbarTarget={target}
                            />
                          )}
                        </QueryContent>
                      </div>
                    </TabsContent>
                    <TabsContent value="detail" className="min-w-0">
                      {path && (
                        <TrafficPageDetail
                          key={path}
                          path={path}
                          range={growthRange}
                          toolbarTarget={target}
                          onPage={openPage}
                          onBack={() => openPages('all')}
                          refresh={pageRefresh}
                        />
                      )}
                    </TabsContent>
                  </>
                )}
              </TrafficToolRow>
            </Tabs>
          </div>
        </TabsContent>
        <TabsContent value="search" className="min-w-0">
          {tab === 'search' && <SearchTabPanel onOpenPage={openPage} />}
        </TabsContent>
        <TabsContent value="crawlers" className="min-w-0">
          {isCrawler && (
            <CrawlerReport
              data={bots.data}
              refreshed={bots.dataUpdatedAt}
              hasTraffic={
                overview.isError
                  ? undefined
                  : overview.data && overview.data.totals.requests > 0
              }
              range={range}
              refresh={crawlerRefresh}
              request={getTraffic}
              queryPrefix={queryPrefix}
              isDenied={isDenied}
              dataError={bots.isError}
            />
          )}
        </TabsContent>
        <TabsContent value="conversion" className="min-w-0">
          <Tabs
            value={conversionView}
            onValueChange={setConversionView}
            className="min-w-0 flex-col gap-3"
          >
            <div data-traffic-context-toolbar className={toolbarRow}>
              <ReportTabs
                labels={conversionViews}
                name={reports.conversion()}
              />
              <div className={`${toolbarControls} ml-auto`}>
                {isFunnel && (
                  <FunnelFiltersForm
                    key={JSON.stringify(filters)}
                    filters={filters}
                    apply={setFilters}
                  />
                )}
                {isGa && (
                  <>
                    <ScopeSelect
                      reportOnly
                      group={gaGroup ?? ''}
                      onGroup={(value) =>
                        setGaGroup(publicReportGroup(value) || undefined)
                      }
                    />
                  </>
                )}
                {isMoney && (
                  <span className="text-muted-foreground text-xs">
                    {m['admin.traffic.detail.paymentWindow']()}
                  </span>
                )}
                <TrafficPeriod since={since} />
              </div>
            </div>
            <TabsContent value="funnel" className="min-w-0 space-y-4">
              <QueryContent query={funnel}>
                {(data) => (
                  <FunnelPanel
                    filters={filters}
                    data={data}
                    filterBy={(key, value) =>
                      setFilters({ ...filters, [key]: value })
                    }
                  />
                )}
              </QueryContent>
            </TabsContent>
            <TabsContent value="ga" className="min-w-0 space-y-3">
              {isGa && <TrafficGa range={range} group={gaGroup} />}
            </TabsContent>
            <TabsContent value="money" className="min-w-0">
              {isMoney && <TrafficMoney range={range} />}
            </TabsContent>
          </Tabs>
        </TabsContent>
      </Tabs>
    </div>
  );
}
