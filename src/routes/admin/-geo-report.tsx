import { useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { trafficPages } from '@/product/traffic';

import { apiGet } from '@/lib/api-client';
import { discoveryPaths } from '@/lib/crawler-report';
import {
  geoBot,
  geoFamilies,
  geoPlatforms,
  geoPurposes,
  type GeoQuery,
  type GeoReport,
  type GeoRow,
} from '@/lib/geo';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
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

import { GeoEdge } from './-geo-edge';
import { count, emptyValue, TrafficTable } from './-traffic-charts';
import {
  toolbarControls,
  toolbarSelect,
  TrafficToolControls,
} from './-traffic-toolbar';

const endpoint = '/api/admin/analytics/traffic/bots';
const presets = ['24h', '7d', '30d', '90d'] as const;
const dayMs = 86_400_000;
const beijingOffsetMs = 8 * 3_600_000;
type Window =
  | { range: (typeof presets)[number] }
  | { from: string; to: string };
type Filters = Pick<GeoQuery, 'platform' | 'purpose'>;
type Drill = Pick<GeoQuery, 'group' | 'family'>;
type AccessCheck = (error: unknown) => boolean;
type GeoSection = 'crawl' | 'referrals';
const priorityPaths = trafficPages;
const purposes = {
  search: m['admin.geo.search'],
  user: m['admin.geo.user'],
  training: m['admin.geo.training'],
  other: m['admin.geo.other'],
};

function beijingTime(
  value: string | number | null | undefined,
  seconds = false
) {
  if (value == null) return emptyValue;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return emptyValue;
  return new Intl.DateTimeFormat(getLocale(), {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(seconds ? { second: '2-digit' } : {}),
  }).format(date);
}

function localPurpose(purpose: string) {
  return Object.hasOwn(purposes, purpose)
    ? purposes[purpose as keyof typeof purposes]()
    : purpose;
}

function useGeoQuery(params: GeoQuery, enabled = true) {
  return useQuery({
    queryKey: ['admin-traffic', 'geo', params],
    queryFn: ({ signal }) => {
      const search = new URLSearchParams({ view: 'geo' });
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== '') search.set(key, String(value));
      }
      return apiGet<GeoReport>(`${endpoint}?${search}`, { signal });
    },
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

function QueryState({
  query,
  isDenied,
  children,
}: {
  query: ReturnType<typeof useGeoQuery>;
  isDenied: AccessCheck;
  children: (data: GeoReport) => ReactNode;
}) {
  if (query.isError)
    return (
      <div
        role="alert"
        className="text-destructive flex flex-wrap items-center gap-2 text-sm"
      >
        {isDenied(query.error)
          ? m['admin.traffic.read_denied']()
          : m['admin.traffic.load_error']()}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void query.refetch()}
        >
          {m['admin.traffic.retry']()}
        </Button>
      </div>
    );
  if (!query.data)
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {m['admin.traffic.loading']()}
      </p>
    );
  return children(query.data);
}

function RangeControls({
  window,
  apply,
  period,
}: {
  period: ReactNode;
  window: Window;
  apply: (value: Window) => void;
}) {
  const [custom, setCustom] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const today = new Date(Date.now() + beijingOffsetMs)
    .toISOString()
    .slice(0, 10);
  return (
    <>
      <div
        role="group"
        aria-label={m['admin.geo.range']()}
        className="flex flex-wrap items-center gap-0.5"
      >
        {presets.map((range) => (
          <Button
            key={range}
            type="button"
            size="sm"
            className="px-1.5"
            variant={
              !custom && 'range' in window && window.range === range
                ? 'default'
                : 'outline'
            }
            aria-pressed={
              !custom && 'range' in window && window.range === range
            }
            onClick={() => {
              setCustom(false);
              setInvalid(false);
              apply({ range });
            }}
          >
            {range}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant={'range' in window ? 'outline' : 'default'}
          aria-haspopup="dialog"
          className="px-1.5"
          onClick={() => {
            setInvalid(false);
            setCustom(true);
          }}
        >
          {m['admin.geo.custom']()}
        </Button>
      </div>
      {period}
      <Dialog open={custom} onOpenChange={setCustom}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{m['admin.geo.custom']()}</DialogTitle>
          </DialogHeader>
          <form
            className="flex w-full flex-wrap items-end gap-2 text-sm"
            noValidate
            onChange={() => setInvalid(false)}
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              const start = String(fields.get('from') ?? '');
              const end = String(fields.get('to') ?? '');
              const from = Date.parse(`${start}T00:00:00+08:00`);
              const to = Date.parse(`${end}T00:00:00+08:00`) + dayMs;
              if (
                !Number.isFinite(from) ||
                !Number.isFinite(to) ||
                from >= to ||
                to - from > 90 * dayMs ||
                end > today
              ) {
                setInvalid(true);
                return;
              }
              apply({
                from: new Date(from).toISOString(),
                to: new Date(to).toISOString(),
              });
              setCustom(false);
            }}
          >
            <label className="space-y-1">
              <span>{m['admin.geo.from']()}</span>
              <Input type="date" name="from" max={today} required />
            </label>
            <label className="space-y-1">
              <span>{m['admin.geo.to']()}</span>
              <Input type="date" name="to" max={today} required />
            </label>
            <Button type="submit" size="sm">
              {m['admin.geo.apply_dates']()}
            </Button>
            <span className="text-muted-foreground text-xs">
              {m['admin.geo.beijing']()}
            </span>
            {invalid && (
              <p role="alert" className="text-destructive w-full">
                {m['admin.geo.bad_dates']()}
              </p>
            )}
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FilterSelect({
  label,
  value,
  options,
  change,
  display = (option) => option,
}: {
  label: string;
  value?: string;
  options: readonly string[];
  change: (value: string | undefined) => void;
  display?: (option: string) => string;
}) {
  return (
    <select
      aria-label={label}
      className={toolbarSelect}
      value={value ?? ''}
      onChange={(event) => change(event.target.value || undefined)}
    >
      <option value="">{label}</option>
      {options.map((option) => (
        <option key={option} value={option}>
          {display(option)}
        </option>
      ))}
    </select>
  );
}

function Matrix({
  data,
  drill,
}: {
  data: GeoReport;
  drill?: (value: Drill, trigger: HTMLButtonElement) => void;
}) {
  const hasBaseline = data.previous.length > 0;
  const byPath = new Map<
    string,
    Map<string, { row: GeoRow; now?: GeoRow; before?: GeoRow }>
  >();
  for (const [period, rows] of [
    ['now', data.rows],
    ['before', data.previous],
  ] as const) {
    for (const row of rows) {
      const families = byPath.get(row.path) ?? new Map();
      const summary = families.get(row.family) ?? { row };
      summary[period] = row;
      families.set(row.family, summary);
      byPath.set(row.path, families);
    }
  }
  function table(title: string, paths: readonly string[]) {
    return (
      <TrafficTable
        title={title}
        columns={[
          m['admin.traffic.crawler.path'](),
          m['admin.geo.platform'](),
          m['admin.geo.purpose'](),
          m['admin.geo.current'](),
          m['admin.geo.previous'](),
          m['admin.geo.change'](),
          m['admin.geo.errors'](),
          m['admin.geo.last_hour'](),
        ]}
        rows={paths.flatMap((path) => {
          const families = byPath.get(path);
          if (!families?.size)
            return [
              {
                key: path,
                cells: [
                  <code>{path}</code>,
                  emptyValue,
                  emptyValue,
                  0,
                  hasBaseline ? 0 : emptyValue,
                  emptyValue,
                  0,
                  m['admin.geo.not_observed'](),
                ],
              },
            ];
          return [...families.values()]
            .sort(
              (a, b) =>
                (b.now?.errors ?? 0) - (a.now?.errors ?? 0) ||
                (b.now?.requests ?? 0) - (a.now?.requests ?? 0)
            )
            .map(({ row, now, before }) => {
              const delta = (now?.requests ?? 0) - (before?.requests ?? 0);
              return {
                key: `${path}:${row.family}`,
                cells: [
                  drill ? (
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto max-w-full p-0 text-left wrap-anywhere whitespace-normal"
                      aria-label={m['admin.geo.open_row']({
                        path,
                        family: row.family,
                      })}
                      onClick={(event) =>
                        drill(
                          { group: path, family: row.family },
                          event.currentTarget
                        )
                      }
                    >
                      <code>{path}</code>
                    </Button>
                  ) : (
                    <code>{path}</code>
                  ),
                  <span>
                    {row.platform}{' '}
                    <code className="text-muted-foreground text-xs">
                      {row.family}
                    </code>
                  </span>,
                  localPurpose(row.purpose),
                  now?.requests ?? 0,
                  hasBaseline ? (before?.requests ?? 0) : emptyValue,
                  hasBaseline
                    ? `${delta > 0 ? '+' : ''}${count(delta)}`
                    : emptyValue,
                  now?.errors ? (
                    <span className="text-destructive font-medium">
                      {count(now.errors)}
                    </span>
                  ) : (
                    0
                  ),
                  now ? (
                    <time dateTime={now.lastHour}>
                      {beijingTime(now.lastHour)}
                    </time>
                  ) : (
                    m['admin.geo.not_observed']()
                  ),
                ],
              };
            });
        })}
      />
    );
  }
  return (
    <>
      {table(m['admin.traffic.crawler.priority'](), priorityPaths)}
      {table(m['admin.traffic.crawler.discovery'](), discoveryPaths)}
    </>
  );
}

function HourHeatmap({ hours }: { hours: GeoReport['hours'] }) {
  const byHour = new Map(hours.map(({ hour, requests }) => [hour, requests]));
  const peak = Math.max(0, ...byHour.values());
  const title = m['admin.geo.hours']();
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {peak === 0 ? (
          <p className="text-muted-foreground text-sm" role="status">
            {m['admin.geo.not_observed']()}
          </p>
        ) : (
          <ul
            aria-label={title}
            role="list"
            className="grid grid-cols-6 gap-1.5 sm:grid-cols-8 lg:grid-cols-12"
          >
            {Array.from({ length: 24 }, (_, hour) => {
              const requests = byHour.get(hour) ?? 0;
              const intensity = requests ? 12 + (65 * requests) / peak : 0;
              return (
                <li
                  key={hour}
                  className="relative isolate min-w-0 overflow-hidden rounded-md border p-1 text-center text-xs tabular-nums"
                >
                  <span
                    aria-hidden="true"
                    className="bg-primary absolute inset-0 -z-10"
                    style={{ opacity: intensity / 200 }}
                  />
                  <span className="block">
                    {String(hour).padStart(2, '0')}:00
                  </span>
                  <strong className="block wrap-anywhere">
                    {count(requests)}
                  </strong>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function timeCell(value: string | null) {
  return value ? (
    <time dateTime={value}>{beijingTime(value, true)}</time>
  ) : (
    emptyValue
  );
}

function interval(ms: number | null) {
  if (ms === null) return emptyValue;
  const divisors = [
    ['day', dayMs],
    ['hour', 3_600_000],
    ['minute', 60_000],
    ['second', 1000],
    ['millisecond', 1],
  ] as const;
  const [unit, divisor] =
    divisors.find(([, size]) => ms >= size) ?? divisors[4];
  return new Intl.NumberFormat(getLocale(), {
    style: 'unit',
    unit,
    maximumFractionDigits: 2,
  }).format(ms / divisor);
}

function VerifiedRevisits({ revisits }: { revisits: GeoReport['revisits'] }) {
  return (
    <div className="space-y-1">
      <TrafficTable
        title={m['admin.geo.revisits']()}
        columns={[
          m['admin.traffic.crawler.path'](),
          m['admin.traffic.bot_family'](),
          m['admin.geo.verified_count'](),
          m['admin.geo.median'](),
          m['admin.geo.latest'](),
          m['admin.geo.release_at'](),
          m['admin.geo.first_after'](),
        ]}
        rows={revisits.map(
          ({ path, family, count, medianMs, last, releaseAt, firstAfter }) => ({
            key: JSON.stringify([path, family]),
            cells: [
              <code>{path}</code>,
              <code>{family}</code>,
              count,
              interval(medianMs),
              timeCell(last),
              timeCell(releaseAt),
              timeCell(firstAfter),
            ],
          })
        )}
      />
    </div>
  );
}

function HumanReferrals({ referrals }: { referrals: GeoReport['referrals'] }) {
  return (
    <div className="space-y-1">
      <TrafficTable
        title={m['admin.geo.referrals']()}
        columns={[
          m['admin.geo.platform'](),
          m['admin.traffic.crawler.path'](),
          m['admin.traffic.crawler.human_visitors'](),
          m['admin.traffic.crawler.human_engaged'](),
        ]}
        rows={referrals.map(({ platform, path, visitors, engaged }) => ({
          key: JSON.stringify([platform, path]),
          cells: [platform, <code>{path}</code>, visitors, engaged],
        }))}
      />
    </div>
  );
}

function proofLabel(proof: string) {
  switch (proof) {
    case 'provider_verified':
      return m['admin.geo.provider_verified']();
    case 'provider_mismatch':
      return m['admin.geo.provider_mismatch']();
    case 'google_verified':
      return m['admin.traffic.crawler.google_verified']();
    case 'edge_bot':
      return m['admin.traffic.crawler.edge_bot']();
    case 'ua_only':
      return m['admin.traffic.crawler.ua_only']();
    default:
      return m['admin.traffic.crawler.unknown_proof']();
  }
}

function VisitTimeline({
  window,
  filters,
  target,
  snapshot,
  isDenied,
}: {
  window: Window;
  filters: Filters;
  target: Drill;
  snapshot: GeoReport;
  isDenied: AccessCheck;
}) {
  const [family, changeFamily] = useState(target.family);
  const [status, changeStatus] = useState<string>();
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const query = useGeoQuery({
    ...window,
    ...filters,
    ...target,
    family,
    status,
    page,
    pageSize,
    asOf: snapshot.asOf,
  });
  const selectableFamilies = geoFamilies.filter((family) => {
    const bot = geoBot(family);
    return (
      (!filters.platform || filters.platform === bot?.platform) &&
      (!filters.purpose || filters.purpose === bot?.purpose)
    );
  });
  return (
    <div className="min-w-0 space-y-4 px-4 pb-4">
      <dl className="grid gap-2 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{m['admin.geo.snapshot']()}</dt>
          <dd>
            <time dateTime={snapshot.asOf}>
              {beijingTime(snapshot.asOf, true)}
            </time>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">
            {m['admin.geo.detail_since']()}
          </dt>
          <dd>
            <time dateTime={snapshot.detailSince}>
              {beijingTime(snapshot.detailSince, true)}
            </time>
          </dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <FilterSelect
          label={m['admin.traffic.bot_family']()}
          value={family}
          options={selectableFamilies}
          change={(value) => {
            changeFamily(value);
            setPage(1);
          }}
        />
        <FilterSelect
          label={m['admin.geo.http_status']()}
          value={status}
          options={['2xx', '3xx', '4xx', '5xx']}
          change={(value) => {
            changeStatus(value);
            setPage(1);
          }}
        />
      </div>
      <QueryState query={query} isDenied={isDenied}>
        {(data) => (
          <>
            {data.items.length ? (
              <TrafficTable
                title={m['admin.traffic.crawler.timeline']()}
                columns={[
                  m['admin.traffic.crawler.time'](),
                  m['admin.traffic.crawler.path'](),
                  m['admin.traffic.bot_family'](),
                  m['admin.geo.http_status'](),
                  m['admin.geo.proof'](),
                  m['admin.geo.latency'](),
                ]}
                rows={data.items.map((item) => ({
                  key: item.id,
                  cells: [
                    <time dateTime={item.observedAt}>
                      {beijingTime(item.observedAt, true)}
                    </time>,
                    <div>
                      <code>{item.safePath}</code>
                      {!!item.hasQuery && (
                        <p className="text-muted-foreground text-xs">
                          {m['admin.traffic.crawler.had_query']()}
                        </p>
                      )}
                    </div>,
                    <code>{item.family}</code>,
                    <div>
                      <span
                        className={
                          item.statusCode >= 400
                            ? 'text-destructive font-medium'
                            : undefined
                        }
                      >
                        {item.statusCode}
                      </span>{' '}
                      <span className="text-muted-foreground text-xs">
                        {item.method}
                      </span>
                    </div>,
                    proofLabel(item.proof),
                    item.durationMs == null
                      ? emptyValue
                      : `${count(item.durationMs)} ms`,
                  ],
                }))}
              />
            ) : (
              <p className="text-muted-foreground text-sm">
                {m['admin.traffic.crawler.event_empty']()}
              </p>
            )}
            {data.total > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p role="status" className="text-muted-foreground text-xs">
                  {m['admin.traffic.crawler.pager']({
                    page: count(data.page),
                    pages: count(Math.ceil(data.total / data.pageSize)),
                    count: count(data.total),
                  })}
                </p>
                {data.total > data.pageSize && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={data.page <= 1}
                      onClick={() => setPage(data.page - 1)}
                    >
                      {m['admin.traffic.previous']()}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={data.page * data.pageSize >= data.total}
                      onClick={() => setPage(data.page + 1)}
                    >
                      {m['admin.traffic.next']()}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </QueryState>
    </div>
  );
}

export function GeoReportPanel({
  isDenied,
  section,
  toolbarTarget,
}: {
  isDenied: AccessCheck;
  section: GeoSection;
  toolbarTarget: HTMLElement | null;
}) {
  const [referralPlatform, setReferralPlatform] = useState<string>();
  const [window, setWindow] = useState<Window>({ range: '7d' });
  const [filters, setFilters] = useState<Filters>({});
  const [detail, setDetail] = useState<{
    target: Drill;
    snapshot: GeoReport;
  }>();
  const opener = useRef<HTMLButtonElement>(null);
  const query = useGeoQuery(window);
  const data = query.data;
  const filtering = Boolean(filters.platform || filters.purpose);
  const filtered = useGeoQuery(
    { ...window, ...filters, asOf: data?.asOf },
    Boolean(section === 'crawl' && data && filtering)
  );
  const hourlyOnly = 'range' in window && window.range === '90d';
  const periodStart = Date.parse(data?.since ?? '');
  const periodEnd = Date.parse(data?.until ?? '');
  const detailAvailable = Boolean(
    data?.enabled &&
    Date.parse(data.detailSince) < Math.min(periodEnd, Date.parse(data.asOf)) &&
    !hourlyOnly
  );
  function openDrill(target: Drill, trigger: HTMLButtonElement) {
    if (!data) return;
    opener.current = trigger;
    setDetail({ target, snapshot: data });
  }
  const crawlContent = (
    <>
      {hourlyOnly && (
        <p className="text-muted-foreground text-sm">
          {m['admin.geo.hourly_only']()}
        </p>
      )}
      <QueryState query={query} isDenied={isDenied}>
        {(data) => (
          <>
            {detailAvailable && Date.parse(data.detailSince) > periodStart && (
              <p className="text-muted-foreground text-xs">
                {m['admin.geo.detail_since']()}: {timeCell(data.detailSince)}
              </p>
            )}
            {!hourlyOnly && data.enabled && !detailAvailable && (
              <p className="text-muted-foreground text-sm">
                {m['admin.geo.no_detail_window']()}
              </p>
            )}
            <QueryState
              query={filtering ? filtered : query}
              isDenied={isDenied}
            >
              {(scoped) => (
                <>
                  <Matrix
                    data={scoped}
                    drill={detailAvailable ? openDrill : undefined}
                  />
                  <HourHeatmap hours={scoped.hours} />
                  {detailAvailable && (
                    <VerifiedRevisits revisits={scoped.revisits} />
                  )}
                </>
              )}
            </QueryState>
          </>
        )}
      </QueryState>
      <Sheet
        open={Boolean(detail)}
        onOpenChange={(open) => {
          if (!open) setDetail(undefined);
        }}
      >
        <SheetContent
          finalFocus={opener}
          showCloseButton={false}
          className="max-w-full overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-4xl"
        >
          <SheetHeader className="gap-1 border-b">
            <SheetTitle>{m['admin.geo.visits']()}</SheetTitle>
            <SheetDescription className="wrap-anywhere">
              {detail?.target.group ?? m['admin.traffic.crawler.all_pages']()} ·{' '}
              {m['admin.geo.beijing']()}
            </SheetDescription>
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
            <VisitTimeline
              window={window}
              filters={filters}
              target={detail.target}
              snapshot={detail.snapshot}
              isDenied={isDenied}
            />
          )}
        </SheetContent>
      </Sheet>
      {data?.edgeConfigured === true && !query.isError && <GeoEdge />}
    </>
  );
  const referralPlatforms = [
    ...new Set(data?.referrals.map(({ platform }) => platform)),
  ].sort();
  const activeReferralPlatform =
    referralPlatform && referralPlatforms.includes(referralPlatform)
      ? referralPlatform
      : undefined;
  const hasPeriod =
    data &&
    !query.isError &&
    Number.isFinite(periodStart) &&
    Number.isFinite(periodEnd);
  const windowLabel = hasPeriod
    ? new Intl.DateTimeFormat(getLocale(), {
        timeZone: 'Asia/Shanghai',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatRange(periodStart, periodEnd)
    : '';
  return (
    <div className="min-w-0 space-y-4">
      <TrafficToolControls target={toolbarTarget}>
        <div data-geo-toolbar className={toolbarControls}>
          {section === 'crawl' ? (
            <>
              <FilterSelect
                label={m['admin.geo.platform']()}
                value={filters.platform}
                options={geoPlatforms}
                display={(platform) =>
                  platform === 'Other' ? m['admin.geo.other']() : platform
                }
                change={(platform) => setFilters({ ...filters, platform })}
              />
              <FilterSelect
                label={m['admin.geo.purpose']()}
                value={filters.purpose}
                options={geoPurposes}
                display={localPurpose}
                change={(purpose) => setFilters({ ...filters, purpose })}
              />
              {detailAvailable && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={(event) => openDrill({}, event.currentTarget)}
                >
                  {m['admin.geo.open_visits']()}
                </Button>
              )}
            </>
          ) : (
            <FilterSelect
              label={m['admin.geo.platform']()}
              value={activeReferralPlatform}
              options={referralPlatforms}
              change={setReferralPlatform}
            />
          )}
          <RangeControls
            window={window}
            apply={setWindow}
            period={
              <span
                data-geo-period
                title={windowLabel || m['admin.geo.beijing']()}
                className="text-muted-foreground bg-muted/60 max-w-full rounded px-2 py-1 text-xs"
              >
                {'from' in window && windowLabel ? (
                  <>{windowLabel} </>
                ) : (
                  <span className="sr-only">{windowLabel} </span>
                )}
                <span title={m['admin.geo.beijing']()}>UTC+8</span>
              </span>
            }
          />
        </div>
      </TrafficToolControls>
      {section === 'crawl' ? (
        crawlContent
      ) : (
        <QueryState query={query} isDenied={isDenied}>
          {(result) => (
            <HumanReferrals
              referrals={
                activeReferralPlatform
                  ? result.referrals.filter(
                      ({ platform }) => platform === activeReferralPlatform
                    )
                  : result.referrals
              }
            />
          )}
        </QueryState>
      )}
    </div>
  );
}
