import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import {
  Activity,
  Bot,
  ChartColumnIncreasing,
  ChevronLeft,
  ChevronRight,
  MousePointer2,
  Radar,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';

import { ApiError, apiGet, apiPatch } from '@/lib/api-client';
import type {
  TrafficBotsResponse,
  TrafficClass,
  TrafficFunnelResponse,
  TrafficOverviewResponse,
  TrafficRange,
  TrafficSamplesResponse,
} from '@/lib/traffic-types';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import {
  classLabels,
  count,
  EmptyTraffic,
  emptyValue,
  OverviewPanel,
  percent,
  ratio,
  ReasonBadges,
  trafficDate,
  TrafficTable,
} from './-traffic-charts';

export const Route = createFileRoute('/admin/traffic')({
  component: TrafficPage,
});

type TrafficTab = 'overview' | 'bots' | 'funnel' | 'samples';
type FunnelFilters = { source?: string; country?: string; pathGroup?: string };
const ranges = [
  ['24h', m['admin.analytics.range_24h']],
  ['7d', m['admin.analytics.range_7d']],
  ['30d', m['admin.analytics.range_30d']],
] as const;
const pageSize = 25;
const endpoint = '/api/admin/analytics/traffic';
const queryPrefix = 'admin-traffic';

function getTraffic<T>(
  name: TrafficTab,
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
    ['Forbidden', 'Unauthorized', 'Invalid or expired admin API key'].includes(
      error.message
    )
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
      {query.data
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
  const totals = data.totals;
  const stats = [
    {
      label: m['admin.traffic.requests'](),
      value: totals.requests,
      hint: m['admin.traffic.visitor_count']({
        count: count(totals.uniqueVisitors),
      }),
      icon: Activity,
    },
    {
      label: m['admin.traffic.human_traffic'](),
      value: totals.humanTotal,
      hint: m['admin.traffic.human_share']({
        rate: percent(totals.humanShare),
      }),
      icon: Users,
    },
    {
      label: m['admin.traffic.engaged'](),
      value: totals.humanEngaged,
      hint: m['admin.traffic.engaged_share']({
        rate: percent(totals.engagedShare),
      }),
      icon: MousePointer2,
    },
    {
      label: m['admin.traffic.class.bot_search'](),
      value: totals.botSearch,
      icon: Search,
    },
    {
      label: m['admin.traffic.class.bot_ai'](),
      value: totals.botAi,
      icon: Bot,
    },
    {
      label: m['admin.traffic.flagged'](),
      value: totals.botAutomated + totals.suspectedBot,
      icon: ShieldAlert,
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 2xl:grid-cols-6">
      {stats.map(({ label, value, hint, icon: Icon }) => (
        <Card key={label} size="sm" className="min-w-0">
          <CardContent className="space-y-1">
            <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <Icon aria-hidden="true" className="size-3.5 shrink-0" />
              {label}
            </div>
            <p className="text-xl font-semibold wrap-anywhere tabular-nums sm:text-2xl">
              {count(value)}
            </p>
            {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function shortenHash(hash: string) {
  return hash.length > 16
    ? `${hash.slice(0, 8)}…${hash.slice(-6)}`
    : hash || emptyValue;
}

function CrawlerRadar({ data }: { data: TrafficBotsResponse }) {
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
  const columns = [
    m['admin.traffic.bot_family'](),
    m['admin.traffic.requests'](),
    '2xx',
    '4xx',
    '5xx',
  ];
  function crawlerCells(bot: TrafficBotsResponse['previewAndTools'][number]) {
    return [
      bot.botFamily || emptyValue,
      bot.requests,
      bot.status2xx,
      bot.status4xx,
      bot.status5xx,
    ];
  }
  function paths(items: string[]) {
    return items.length ? (
      <ul className="max-w-64 space-y-0.5 font-mono text-xs wrap-anywhere whitespace-normal">
        {items.map((path) => (
          <li key={path}>{path}</li>
        ))}
      </ul>
    ) : (
      emptyValue
    );
  }
  return (
    <div className="space-y-4">
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <TrafficTable
          title={m['admin.traffic.search_crawlers']()}
          columns={[...columns, m['admin.traffic.crawled_paths']()]}
          rows={data.searchBots.map((bot) => ({
            key: bot.botFamily,
            cells: [...crawlerCells(bot), paths(bot.topPaths)],
          }))}
        />
        <TrafficTable
          title={m['admin.traffic.ai_crawlers']()}
          columns={[
            ...columns,
            m['admin.traffic.llms_hits'](),
            m['admin.traffic.crawled_paths'](),
          ]}
          rows={data.aiBots.map((bot) => ({
            key: bot.botFamily,
            cells: [
              ...crawlerCells(bot),
              <Badge variant={bot.llmsHits ? 'default' : 'outline'}>
                {count(bot.llmsHits)}
              </Badge>,
              paths(bot.topPaths),
            ],
          }))}
        />
        <TrafficTable
          title={m['admin.traffic.preview_crawlers']()}
          columns={columns}
          rows={data.previewAndTools.map((bot) => ({
            key: bot.botFamily,
            cells: crawlerCells(bot),
          }))}
        />
        <TrafficTable
          title={m['admin.traffic.automation']()}
          columns={columns}
          rows={data.automatedThreats.map((bot) => ({
            key: bot.botFamily,
            cells: crawlerCells(bot),
          }))}
        />
      </div>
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
            trafficDate(network.lastSeen),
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
              onClick={() => target && restriction.mutate(target)}
            >
              {restriction.isPending
                ? m['admin.traffic.restrict_saving']()
                : m['admin.traffic.restrict_action']()}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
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
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      {filterFields.map(([key, label]) => (
        <label key={key} className="min-w-28 grow space-y-1 md:max-w-48">
          <span className="text-muted-foreground text-xs">{label()}</span>
          <Input name={key} defaultValue={filters[key]} maxLength={500} />
        </label>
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
  data,
  filterBy,
}: {
  data: TrafficFunnelResponse;
  filterBy: (key: 'source' | 'pathGroup', value: string) => void;
}) {
  const steps = data.steps;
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
        className="text-primary max-w-64 text-left wrap-anywhere whitespace-normal underline-offset-4 hover:underline"
        onClick={() => filterBy(key, value)}
      >
        {value || (key === 'source' ? m['admin.traffic.direct']() : emptyValue)}
      </button>
    );
  }
  return (
    <div className="space-y-4">
      <Card size="sm">
        <CardHeader>
          <CardTitle>{m['admin.traffic.tab_funnel']()}</CardTitle>
          <p className="text-muted-foreground text-xs">
            {m['admin.traffic.funnel_hint']()}
          </p>
        </CardHeader>
        <CardContent>
          {stages.some(([, value]) => value > 0) ? (
            <ol className="grid grid-cols-2 gap-2 md:grid-cols-4 2xl:grid-cols-7">
              {stages.map(([label, value], index) => (
                <li
                  key={label}
                  className="bg-muted/50 min-w-0 space-y-1 rounded-lg p-3"
                >
                  <div className="text-muted-foreground text-xs">{label}</div>
                  <div className="text-lg font-semibold wrap-anywhere tabular-nums">
                    {count(value)}
                  </div>
                  {index > 0 && (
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
            row.signups,
            row.paid,
            ratio(row.paid, row.signups),
          ],
        }))}
      />
      <TrafficTable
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
                {item.statusCode} · {item.pathGroup || emptyValue}
              </div>
            </div>,
            <div>
              {classLabels[item.trafficClass]()}{' '}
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
            trafficDate(item.createdAt),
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

function TrafficPage() {
  const [range, setRange] = useState<TrafficRange>('7d');
  const [tab, setTab] = useState<TrafficTab>('overview');
  const [filters, setFilters] = useState<FunnelFilters>({});
  const [trafficClass, setTrafficClass] = useState<TrafficClass>();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const overview = useQuery({
    queryKey: [queryPrefix, 'overview', range],
    queryFn: ({ signal }) =>
      getTraffic<TrafficOverviewResponse>('overview', range, signal),
    retry: false,
  });
  const bots = useQuery({
    queryKey: [queryPrefix, 'bots', range],
    queryFn: ({ signal }) =>
      getTraffic<TrafficBotsResponse>('bots', range, signal),
    enabled: tab === 'bots',
    retry: false,
  });
  const funnel = useQuery({
    queryKey: [queryPrefix, 'funnel', range, filters],
    queryFn: ({ signal }) =>
      getTraffic<TrafficFunnelResponse>('funnel', range, signal, filters),
    enabled: tab === 'funnel',
    retry: false,
  });
  const samples = useQuery({
    queryKey: [queryPrefix, 'samples', range, trafficClass, search, page],
    queryFn: ({ signal }) =>
      getTraffic<TrafficSamplesResponse>('samples', range, signal, {
        trafficClass,
        search: search || undefined,
        page: String(page),
        pageSize: String(pageSize),
      }),
    enabled: tab === 'samples',
    retry: false,
  });
  const activeQuery = { overview, bots, funnel, samples }[tab];
  const refreshing = overview.isFetching || activeQuery.isFetching;
  function refresh() {
    void overview.refetch();
    if (tab !== 'overview') void activeQuery.refetch();
  }
  return (
    <div className="min-w-0 space-y-4 p-4 md:space-y-5 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Radar
              className="text-primary size-5 shrink-0"
              aria-hidden="true"
            />
            {m['admin.traffic.title']()}
          </h1>
          <p className="text-muted-foreground mt-1 max-w-3xl text-sm">
            {m['admin.traffic.description']()}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="bg-muted flex rounded-lg p-1"
            role="group"
            aria-label={m['admin.traffic.range']()}
          >
            {ranges.map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={value === range ? 'outline' : 'ghost'}
                aria-pressed={value === range}
                onClick={() => {
                  setRange(value);
                  setPage(1);
                }}
              >
                {label()}
              </Button>
            ))}
          </div>
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={m['admin.analytics.refresh']()}
            disabled={refreshing}
            onClick={refresh}
          >
            <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} />
          </Button>
        </div>
      </header>

      <div className="bg-muted/55 text-muted-foreground flex items-start gap-2 rounded-lg p-3 text-sm">
        <ChartColumnIncreasing
          className="mt-0.5 size-4 shrink-0"
          aria-hidden="true"
        />
        <p>{m['admin.traffic.method']()}</p>
      </div>

      <QueryContent query={overview}>
        {(data) => <TrafficKpis data={data} />}
      </QueryContent>

      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as TrafficTab)}
        className="min-w-0 flex-col"
      >
        <TabsList
          aria-label={m['admin.traffic.nav']()}
          className="grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-4"
        >
          <TabsTrigger value="overview" className="min-h-8 whitespace-normal">
            {m['admin.traffic.tab_overview']()}
          </TabsTrigger>
          <TabsTrigger value="bots" className="min-h-8 whitespace-normal">
            {m['admin.traffic.tab_bots']()}
          </TabsTrigger>
          <TabsTrigger value="funnel" className="min-h-8 whitespace-normal">
            {m['admin.traffic.tab_funnel']()}
          </TabsTrigger>
          <TabsTrigger value="samples" className="min-h-8 whitespace-normal">
            {m['admin.traffic.tab_samples']()}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="min-w-0 pt-2">
          {overview.data && <OverviewPanel data={overview.data} />}
        </TabsContent>
        <TabsContent value="bots" className="min-w-0 pt-2">
          <QueryContent query={bots}>
            {(data) => <CrawlerRadar data={data} />}
          </QueryContent>
        </TabsContent>
        <TabsContent value="funnel" className="min-w-0 space-y-4 pt-2">
          <FunnelFiltersForm
            key={JSON.stringify(filters)}
            filters={filters}
            apply={setFilters}
          />
          <QueryContent query={funnel}>
            {(data) => (
              <FunnelPanel
                data={data}
                filterBy={(key, value) =>
                  setFilters({ ...filters, [key]: value })
                }
              />
            )}
          </QueryContent>
        </TabsContent>
        <TabsContent value="samples" className="min-w-0 space-y-4 pt-2">
          <form
            className="flex flex-wrap items-end gap-2"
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
            <label className="min-w-36 space-y-1">
              <span className="text-muted-foreground text-xs">
                {m['admin.traffic.type']()}
              </span>
              <select
                className="border-input bg-background block h-8 w-full rounded-lg border px-2 text-sm"
                value={trafficClass ?? ''}
                onChange={(event) => {
                  setTrafficClass(
                    (event.target.value || undefined) as
                      | TrafficClass
                      | undefined
                  );
                  setPage(1);
                }}
              >
                <option value="">{m['admin.analytics.any']()}</option>
                {Object.entries(classLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label()}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-40 grow space-y-1 md:max-w-80">
              <span className="text-muted-foreground text-xs">
                {m['admin.traffic.sample_search']()}
              </span>
              <Input
                name="search"
                type="search"
                defaultValue={search}
                maxLength={500}
                placeholder={m['admin.traffic.sample_placeholder']()}
              />
            </label>
            <Button type="submit" variant="outline">
              {m['admin.traffic.apply']()}
            </Button>
          </form>
          <QueryContent query={samples}>
            {(data) => <SamplesTable data={data} setPage={setPage} />}
          </QueryContent>
        </TabsContent>
      </Tabs>
    </div>
  );
}
