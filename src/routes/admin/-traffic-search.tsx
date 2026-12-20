import { useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';

import { apiGet } from '@/lib/api-client';
import type { SearchHistorySummary } from '@/lib/traffic-history';
import {
  isSearchUnavailable,
  searchMetricDelta,
  type SearchInspection,
  type SearchMetrics,
  type SearchPageSummary,
  type SearchPerformance,
  type SearchPeriod,
  type SearchUnavailable,
  type TrafficSearchReport,
  type TrafficSearchSummaryReport,
} from '@/lib/traffic-search';
import { m } from '@/paraglide/messages.js';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { count, EmptyTraffic } from './-traffic-charts';
import {
  trafficAccessMessage,
  trafficAccessStatus,
  TrafficHistoryNotice,
  useTrafficHistory,
} from './-traffic-history';
import { PublicPageLink, publicPagePath } from './-traffic-pages';
import { toolbarControls, TrafficToolControls } from './-traffic-toolbar';

const statusText = {
  not_configured: m['admin.traffic.search.not_configured'],
  invalid_config: m['admin.traffic.search.invalid_config'],
  invalid_path: m['admin.traffic.search.invalid_path'],
  unavailable: m['admin.traffic.search.unavailable'],
  permission_denied: m['admin.traffic.search.permission_denied'],
  quota_limited: m['admin.traffic.search.quota_limited'],
  insufficient_coverage: m['admin.traffic.search.insufficient_coverage'],
};
const verdictText = {
  PASS: m['admin.traffic.search.indexed'],
  PARTIAL: m['admin.traffic.search.index_partial'],
  FAIL: m['admin.traffic.search.index_failed'],
  NEUTRAL: m['admin.traffic.search.index_neutral'],
  VERDICT_UNSPECIFIED: m['admin.traffic.search.index_unknown'],
};
const verdictClass = {
  PASS: 'border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  PARTIAL:
    'border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
  NEUTRAL: 'border-border bg-muted text-muted-foreground',
  FAIL: 'border-rose-200 bg-rose-100 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-300',
  VERDICT_UNSPECIFIED: 'text-muted-foreground',
};
const metrics = [
  ['clicks', m['admin.traffic.search.clicks']],
  ['impressions', m['admin.traffic.search.impressions']],
  ['ctr', m['admin.traffic.search.ctr']],
  ['position', m['admin.traffic.search.position']],
] as const;
const periodLabels = [
  m['admin.traffic.search.current'],
  m['admin.traffic.search.previous'],
];
const description = 'text-muted-foreground text-xs';
const cell = 'border-b px-2 py-2 align-top';
const missing = '—';
const endpoint = '/api/admin/analytics/traffic/google';
const tabs = [
  ['performance', m['admin.traffic.search.tab_performance']],
  ['keywords', m['admin.traffic.search.tab_keywords']],
  ['index', m['admin.traffic.search.tab_index']],
] as const;
type SortMetric = keyof SearchMetrics;
const sortClass =
  'border-input bg-background h-8 max-w-full rounded-lg border px-2 text-sm';

function MetricSort({
  value,
  onChange,
}: {
  value: SortMetric;
  onChange: (metric: SortMetric) => void;
}) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs">
      {m['admin.traffic.v12.search.sort']()}
      <select
        className={sortClass}
        value={value}
        onChange={(event) => onChange(event.target.value as SortMetric)}
      >
        {metrics.map(([key, label]) => (
          <option key={key} value={key}>
            {label()}
          </option>
        ))}
      </select>
    </label>
  );
}

function compareMetric(
  key: SortMetric,
  left?: SearchMetrics | null,
  right?: SearchMetrics | null
) {
  const a = left?.[key];
  const b = right?.[key];
  if (a == null) return b == null ? 0 : 1;
  if (b == null) return -1;
  return key === 'position' ? a - b : b - a;
}

function formatMetric(
  key: keyof SearchMetrics,
  value: number | null,
  delta = false
) {
  if (value === null) return missing;
  const text =
    key === 'ctr'
      ? `${(value * 100).toFixed(2)}${delta ? '' : '%'}`
      : key === 'position'
        ? value.toFixed(2)
        : String(value);
  // Suppress rounded negative/positive zero changes.
  return delta
    ? Number(text) === 0
      ? text.replace(/^-/, '')
      : value > 0
        ? `+${text}`
        : text
    : text;
}

function periodNote(
  status: SearchPeriod['totalsStatus'] | SearchPeriod['queriesStatus'],
  queries = false
) {
  if (status === 'ok') return null;
  if (status === 'empty')
    return queries
      ? m['admin.traffic.search.no_queries']()
      : m['admin.traffic.search.no_totals']();
  if (status === 'limited') return m['admin.traffic.search.query_limit']();
  return statusText[status]();
}

function PerformanceStatus({
  status,
}: {
  status: Exclude<SearchPerformance['status'], 'ok'>;
}) {
  return (
    <p className={description}>
      {status === 'empty'
        ? m['admin.traffic.search.no_final']()
        : statusText[status]()}
      {' · '}
      {missing}
    </p>
  );
}

type AvailablePerformance = Extract<SearchPerformance, { status: 'ok' }>;

function PeriodDates({ period }: { period: SearchPeriod }) {
  return (
    <>
      <time>{period.start}</time> – <time>{period.end}</time>
    </>
  );
}

const numericCell =
  'border-b px-2 py-1.5 text-right whitespace-nowrap tabular-nums';

function MetricHeaders() {
  return metrics.map(([key, label]) => (
    <th key={key} scope="col" className={numericCell}>
      {label()}
    </th>
  ));
}

function MetricCells({ values }: { values: SearchMetrics | null }) {
  return metrics.map(([key]) => (
    <td key={key} className={numericCell}>
      {formatMetric(key, values?.[key] ?? null)}
    </td>
  ));
}

function PeriodInfo({
  period,
  index,
  queries = false,
}: {
  period: SearchPeriod;
  index: number;
  queries?: boolean;
}) {
  const notes = new Set([
    periodNote(queries ? period.queriesStatus : period.totalsStatus, queries),
    period.coverage === 'unconfirmed'
      ? statusText.insufficient_coverage()
      : null,
  ]);
  return (
    <>
      {periodLabels[index]()}{' '}
      <span className={description}>
        <PeriodDates period={period} />
        {[...notes].map((note) => note && <span key={note}> · {note}</span>)}
      </span>
    </>
  );
}

function Performance({
  report,
  compare,
  openKeywords,
}: {
  report: AvailablePerformance;
  compare: boolean;
  openKeywords?: () => void;
}) {
  const { current, previous } = report;
  const periods = compare ? [current, previous] : [current];
  return (
    <div className="min-w-0 space-y-4">
      <div className="overflow-x-auto">
        <table
          aria-label={m['admin.traffic.search.totals']()}
          className="w-full text-left text-xs tabular-nums"
        >
          <thead>
            <tr>
              <th scope="col" className={cell}>
                {m['admin.traffic.search.totals']()}
              </th>
              <MetricHeaders />
            </tr>
          </thead>
          <tbody>
            {periods.map((period, index) => (
              <tr key={index}>
                <th
                  scope="row"
                  className="border-b px-2 py-1.5 font-medium whitespace-nowrap"
                >
                  <PeriodInfo period={period} index={index} />
                </th>
                <MetricCells values={period.metrics} />
              </tr>
            ))}
            {compare && current.metrics && previous.metrics && (
              <tr className="text-muted-foreground">
                <th scope="row" className="border-b px-2 py-1.5 font-medium">
                  {m['admin.traffic.search.change']()}
                </th>
                {metrics.map(([key]) => (
                  <td key={key} className={numericCell}>
                    {formatMetric(
                      key,
                      searchMetricDelta(
                        current.metrics?.[key] ?? null,
                        previous.metrics?.[key] ?? null
                      ),
                      true
                    )}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {openKeywords && (
        <Button
          size="sm"
          type="button"
          variant="outline"
          onClick={openKeywords}
        >
          {m['admin.traffic.search.view_keywords']()}
        </Button>
      )}
    </div>
  );
}

function Queries({
  report,
  compare,
  keyword,
  onKeyword,
  flat,
}: {
  report: AvailablePerformance;
  compare: boolean;
  keyword: string;
  onKeyword: (value: string) => void;
  flat: boolean;
}) {
  const [sort, setSort] = useState<SortMetric>('clicks');
  const { current, previous } = report;
  const periods = compare ? [current, previous] : [current];
  const match = keyword.trim().toLowerCase();
  const queries = report.queries
    .filter(
      (row) =>
        (compare || row.current) && row.query.toLowerCase().includes(match)
    )
    .sort(
      (a, b) =>
        compareMetric(sort, a.current, b.current) ||
        a.query.localeCompare(b.query)
    );
  const filterLabel = m['admin.traffic.search.keyword_filter']();
  if (
    flat &&
    !report.queries.some((row) => row.current || (compare && row.previous))
  ) {
    return (
      <p role="status" className={description}>
        {periodNote(current.queriesStatus, true) ??
          m['admin.traffic.search.no_queries']()}
      </p>
    );
  }
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">
          {m['admin.traffic.search.queries']()}
        </h3>
        {(!flat ||
          periods.some((period) => period.queriesStatus === 'limited')) && (
          <span className={description}>
            {m['admin.traffic.search.query_note']()}
          </span>
        )}
        <Input
          type="search"
          aria-label={filterLabel}
          placeholder={filterLabel}
          className="min-w-0 flex-1 sm:max-w-64"
          value={keyword}
          onChange={(event) => onKeyword(event.target.value)}
        />
        {keyword && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onKeyword('')}
          >
            {m['admin.traffic.search.keyword_clear']()}
          </Button>
        )}
        <MetricSort value={sort} onChange={setSort} />
      </div>
      {periods.map((period, index) => {
        const note = periodNote(period.queriesStatus, true);
        if (flat && !note) return null;
        return (
          <p key={index} className={description}>
            {flat ? (
              <>
                {periodLabels[index]()} · {note}
              </>
            ) : (
              <PeriodInfo period={period} index={index} queries />
            )}
          </p>
        );
      })}
      {queries.length ? (
        <div className="overflow-x-auto">
          <table
            aria-label={m['admin.traffic.search.queries']()}
            className="w-full text-left text-xs whitespace-nowrap tabular-nums"
          >
            <thead>
              {compare && (
                <tr>
                  <th scope="col" rowSpan={2} className={cell}>
                    {m['admin.traffic.search.query']()}
                  </th>
                  {periodLabels.map((label) => (
                    <th
                      key={label()}
                      scope="colgroup"
                      colSpan={metrics.length}
                      className="border-b py-1 text-center"
                    >
                      {label()}
                    </th>
                  ))}
                </tr>
              )}
              <tr>
                {!compare && (
                  <th scope="col" className={cell}>
                    {m['admin.traffic.search.query']()}
                  </th>
                )}
                <MetricHeaders />
                {compare && <MetricHeaders />}
              </tr>
            </thead>
            <tbody>
              {queries.map(({ query, current, previous }) => (
                <tr key={query} className="hover:bg-muted/50">
                  <th scope="row" className="border-b px-2 py-1.5 font-medium">
                    <bdi>{query}</bdi>
                  </th>
                  <MetricCells values={current} />
                  {compare && <MetricCells values={previous} />}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p role="status" className={description}>
          {match && <>{m['admin.traffic.search.keyword_no_match']()} · </>}
          <span>{missing}</span>
        </p>
      )}
    </div>
  );
}

export function IndexStatusBadge({
  inspection,
}: {
  inspection: SearchInspection;
}) {
  const verdict =
    inspection.status === 'ok' ? inspection.verdict : 'VERDICT_UNSPECIFIED';
  return (
    <Badge
      variant="outline"
      className={verdictClass[verdict]}
      data-index-verdict={verdict}
      title={
        inspection.status === 'ok' || inspection.status === 'empty'
          ? undefined
          : statusText[inspection.status]()
      }
    >
      {verdictText[verdict]()}
    </Badge>
  );
}

function InspectionTime({ value }: { value: string }) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return missing;
  const utc = new Date(timestamp).toISOString().slice(0, 19).replace('T', ' ');
  const fullTime = utc + ' UTC';
  return (
    <time
      dateTime={value}
      title={fullTime}
      aria-label={fullTime}
      className="cursor-help whitespace-nowrap tabular-nums"
    >
      {utc.slice(5, 16)}
    </time>
  );
}

function Inspection({ result }: { result: SearchInspection }) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs sm:gap-x-4"
      aria-label={m['admin.traffic.search.inspection']()}
      role="group"
    >
      <IndexStatusBadge inspection={result} />
      {isSearchUnavailable(result.status) && (
        <span role="status" className={description}>
          {statusText[result.status]()}
        </span>
      )}
      {result.status === 'ok' && (
        <dl className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:gap-x-4">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">
              {m['admin.traffic.search.checked']()}
            </dt>
            <dd>
              <InspectionTime value={result.checkedAt} />
            </dd>
          </div>
          {result.lastCrawlTime && (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-muted-foreground">
                {m['admin.traffic.search.last_crawl']()}
              </dt>
              <dd>
                <InspectionTime value={result.lastCrawlTime} />
              </dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}

function hasReportFailure(report: TrafficSearchReport | undefined) {
  if (!report) return true;
  if (report.status !== 'ok') return isSearchUnavailable(report.status);
  const { performance, inspection } = report;
  return (
    isSearchUnavailable(inspection.status) ||
    isSearchUnavailable(performance.status) ||
    (performance.status === 'ok' &&
      [performance.current, performance.previous].some(
        (period) =>
          isSearchUnavailable(period.totalsStatus) ||
          isSearchUnavailable(period.queriesStatus)
      ))
  );
}

export function TrafficSearch({
  path,
  scope,
  flat = false,
}: {
  path: string;
  scope?: ReactNode;
  flat?: boolean;
}) {
  const [section, setSection] = useState('performance');
  const [compare, setCompare] = useState(true);
  const [filters, setFilters] = useState({ path, keyword: '' });
  const keywordsTab = useRef<HTMLButtonElement>(null);
  if (filters.path !== path) setFilters({ path, keyword: '' });
  const setKeyword = (keyword: string) => setFilters({ ...filters, keyword });
  const openKeywords = (value: string) => {
    setKeyword(value);
    setSection('keywords');
    keywordsTab.current?.focus();
  };
  const query = useTrafficSearch(path);
  const data = query.data;
  const retry = !query.isPending && (query.isError || hasReportFailure(data));

  function renderPanel(id?: (typeof tabs)[number][0]) {
    if (query.isPending) {
      return (
        <p role="status" className={description}>
          {m['admin.traffic.search.loading']()}
        </p>
      );
    }
    if (query.isError || !data) {
      return (
        <p role="alert" className={description}>
          {trafficAccessMessage(query.error) ?? statusText.unavailable()}
        </p>
      );
    }
    if (data.status !== 'ok') {
      return (
        <p role="status" className={description}>
          {(statusText[data.status] ?? statusText.unavailable)()}
        </p>
      );
    }
    if (id === 'index') return <Inspection result={data.inspection} />;
    const { performance } = data;
    const priorQueries =
      performance.status === 'ok' &&
      performance.queries.some((row) => row.previous);
    const priorTotals =
      performance.status === 'ok' && performance.previous.metrics !== null;
    const canCompare = priorQueries || priorTotals;
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {flat ? (
            <Inspection result={data.inspection} />
          ) : (
            <p className={description}>
              {m['admin.traffic.search.period_note']()}
            </p>
          )}
          {canCompare && (
            <Button
              size="sm"
              type="button"
              variant={compare ? 'secondary' : 'outline'}
              aria-pressed={compare}
              onClick={() => setCompare(!compare)}
            >
              {m['admin.traffic.search.compare_toggle']()}
            </Button>
          )}
        </div>
        {performance.status !== 'ok' ? (
          <PerformanceStatus status={performance.status} />
        ) : (
          <>
            {compare &&
              !priorTotals &&
              (flat || id === 'performance') &&
              isSearchUnavailable(performance.previous.totalsStatus) && (
                <p role="status" className={description}>
                  {m['admin.traffic.search.previous']()} ·{' '}
                  {periodNote(performance.previous.totalsStatus)}
                </p>
              )}
            {compare &&
              !priorQueries &&
              (flat || id === 'keywords') &&
              isSearchUnavailable(performance.previous.queriesStatus) && (
                <p role="status" className={description}>
                  {m['admin.traffic.search.previous']()} ·{' '}
                  {periodNote(performance.previous.queriesStatus, true)}
                </p>
              )}
            {(flat || id === 'performance') && (
              <Performance
                report={performance}
                compare={compare && priorTotals}
                openKeywords={flat ? undefined : () => openKeywords('')}
              />
            )}
            {(flat || id === 'keywords') && (
              <Queries
                report={performance}
                compare={compare && priorQueries}
                flat={flat && (!priorQueries || priorTotals)}
                keyword={filters.keyword}
                onKeyword={setKeyword}
              />
            )}
          </>
        )}
      </>
    );
  }

  return (
    <section
      className="min-w-0 space-y-3 rounded-xl border p-3"
      aria-busy={query.isFetching}
    >
      {flat ? (
        renderPanel()
      ) : (
        <>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="min-w-0 font-semibold wrap-anywhere">
              {m['admin.traffic.search.title']()}{' '}
              {!scope && (
                <code className="text-muted-foreground text-xs font-normal">
                  {path}
                </code>
              )}
            </h2>
            {scope && (
              <div className="max-w-full min-w-0 flex-[1_1_14rem] sm:max-w-md [&_select]:w-full">
                {scope}
              </div>
            )}
          </header>
          <Tabs value={section} onValueChange={setSection} className="flex-col">
            <TabsList
              aria-label={m['admin.traffic.search.title']()}
              className="grid h-auto! w-full grid-cols-2 sm:w-fit sm:grid-cols-3"
            >
              {tabs.map(([id, label]) => (
                <TabsTrigger
                  key={id}
                  value={id}
                  className="px-2 py-1.5"
                  ref={id === 'keywords' ? keywordsTab : undefined}
                >
                  {label()}
                </TabsTrigger>
              ))}
            </TabsList>
            {tabs.map(([id]) => (
              <TabsContent
                key={id}
                value={id}
                className="min-w-0 space-y-3 pt-2"
              >
                {renderPanel(id)}
              </TabsContent>
            ))}
          </Tabs>
        </>
      )}
      {retry && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {m['admin.traffic.search.retry']()}
        </Button>
      )}
    </section>
  );
}

export function useTrafficSearch(path: string) {
  return useQuery({
    queryKey: ['traffic-search-console', path],
    queryFn: ({ signal }) =>
      apiGet<TrafficSearchReport>(
        `${endpoint}/search?${new URLSearchParams({ group: path })}`,
        { signal, cache: 'no-store' }
      ),
    select: (report) =>
      !report ||
      (report.status === 'ok'
        ? report.path !== path
        : !Object.hasOwn(statusText, report.status))
        ? undefined
        : report,
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

function SearchTrend({ history }: { history: SearchHistorySummary }) {
  const [metric, setMetric] = useState<'clicks' | 'impressions'>('clicks');
  const rows = [...history.rows].sort((a, b) => a.day.localeCompare(b.day));
  const series = [metrics[0], metrics[1]] as const;
  return (
    <section className="min-w-0 space-y-2 rounded-xl border p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          {m['admin.traffic.v12.search.trend']()}
        </h2>
        <div
          role="group"
          aria-label={m['admin.traffic.search.metric']()}
          className="flex flex-wrap gap-1"
        >
          {series.map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              type="button"
              variant={metric === key ? 'secondary' : 'outline'}
              aria-pressed={metric === key}
              onClick={() => setMetric(key)}
            >
              {label()}
            </Button>
          ))}
        </div>
      </div>
      <p className={description}>
        {m['admin.traffic.v12.search.coverage']({
          start: rows[0]?.day ?? history.startDate,
          end: rows.at(-1)?.day ?? history.endDate,
          days: count(rows.length),
        })}
        {history.partial && <> · {m['admin.traffic.v12.search.partial']()}</>}
      </p>
      <ChartContainer
        config={{
          clicks: { label: metrics[0][1](), color: 'var(--chart-1)' },
          impressions: { label: metrics[1][1](), color: 'var(--chart-2)' },
        }}
        className="aspect-auto h-52 w-full"
      >
        <LineChart accessibilityLayer data={rows}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="day"
            tickFormatter={(day: string) => day.slice(5)}
            minTickGap={22}
          />
          <YAxis allowDecimals={false} width={46} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Line
            dataKey={metric}
            stroke={`var(--color-${metric})`}
            strokeWidth={2}
            dot={rows.length === 1}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </section>
  );
}

function SearchHistory({ history }: { history: SearchHistorySummary | null }) {
  if (!history) return <SearchHistoryFallback />;
  if (history.rows.length) return <SearchTrend history={history} />;
  return (
    <TrafficHistoryNotice
      title={m['admin.traffic.v12.search.trend']()}
      status="empty"
    />
  );
}

function SearchHistoryFallback() {
  const report = useTrafficHistory('gsc');
  if (report.status === 'ok' && report.provider === 'gsc') {
    return <SearchTrend history={report.history} />;
  }
  return (
    <TrafficHistoryNotice
      title={m['admin.traffic.v12.search.trend']()}
      status={report.status === 'ok' ? 'unavailable' : report.status}
    />
  );
}

function currentMetrics({ performance }: SearchPageSummary) {
  return performance.status === 'ok' ? performance.current.metrics : null;
}

export function TrafficSearchOverview({
  onOpenPage,
  toolbarTarget,
}: {
  toolbarTarget?: HTMLElement | null;
  onOpenPage?: (path: string) => void;
}) {
  const [path, setPath] = useState<string>();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortMetric>('clicks');
  const query = useQuery({
    queryKey: ['traffic-search-console', 'summary'],
    queryFn: ({ signal }) =>
      apiGet<TrafficSearchSummaryReport>(`${endpoint}/search-summary`, {
        signal,
        cache: 'no-store',
      }),
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (path) {
    return (
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={() => setPath(undefined)}
          >
            {m['admin.traffic.v12.search.back']()}
          </Button>
        </div>
        <TrafficSearch key={path} path={path} />
      </div>
    );
  }
  const report = query.isError ? undefined : query.data;
  const controls = (
    <TrafficToolControls target={toolbarTarget}>
      <div className={toolbarControls}>
        {report?.status === 'ok' && (
          <>
            <Input
              className="h-8 w-40 max-w-full sm:w-44"
              type="search"
              aria-label={m['admin.traffic.v12.search.filter_pages']()}
              placeholder={m['admin.traffic.v12.search.filter_pages']()}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <MetricSort value={sort} onChange={setSort} />
          </>
        )}
        <span className="text-muted-foreground text-xs">
          {m['admin.traffic.shell.gscWindow']()}
        </span>
      </div>
    </TrafficToolControls>
  );
  if (query.isPending)
    return (
      <>
        {controls}
        <p role="status">{m['admin.traffic.search.loading']()}</p>
      </>
    );
  if (!report || report.status !== 'ok') {
    const status = trafficAccessStatus(query.error);
    return (
      <>
        <TrafficHistoryNotice
          title={m['admin.traffic.v12.search.trend']()}
          status={
            status ??
            (report?.status === 'not_configured'
              ? 'not_configured'
              : 'unavailable')
          }
        />
        {controls}
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 text-sm"
        >
          {report
            ? (statusText[report.status] ?? statusText.unavailable)()
            : (trafficAccessMessage(query.error) ?? statusText.unavailable())}
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {m['admin.traffic.search.retry']()}
          </Button>
        </div>
      </>
    );
  }
  const term = search.trim().toLowerCase();
  const pages = report.pages
    .filter(({ path }) => path.toLowerCase().includes(term))
    .sort(
      (a, b) =>
        compareMetric(sort, currentMetrics(a), currentMetrics(b)) ||
        a.path.localeCompare(b.path)
    );
  return (
    <div className="min-w-0 space-y-4">
      <SearchHistory history={report.history} />
      {controls}
      <p className={description}>{m['admin.traffic.search.period_note']()}</p>
      <SearchPagesTable
        columns={[
          m['admin.traffic.reports.name'](),
          m['admin.traffic.search.verdict'](),
          m['admin.traffic.search.last_crawl'](),
          ...metrics.map(([, label]) => label()),
          m['admin.traffic.v12.search.query_count'](),
        ]}
        onOpen={onOpenPage ?? setPath}
        rows={pages.map(({ path, performance, inspection }) => ({
          path,
          cells: [
            <PublicPageLink
              path={path}
              onOpen={() => (onOpenPage ?? setPath)(path)}
            />,
            <IndexStatusBadge inspection={inspection} />,
            inspection.status === 'ok' && inspection.lastCrawlTime ? (
              <InspectionTime value={inspection.lastCrawlTime} />
            ) : (
              missing
            ),
            ...metrics.map(([key]) => {
              if (performance.status !== 'ok') return missing;
              const current = performance.current.metrics?.[key] ?? null;
              const delta = searchMetricDelta(
                current,
                performance.previous.metrics?.[key] ?? null
              );
              return (
                <span>
                  {formatMetric(key, current)}
                  {(key === 'clicks' || key === 'impressions') &&
                    delta !== null && (
                      <span
                        className="text-muted-foreground ml-1 text-xs"
                        aria-label={m['admin.traffic.search.change']()}
                      >
                        ({formatMetric(key, delta, true)})
                      </span>
                    )}
                </span>
              );
            }),
            performance.status === 'ok' &&
            [performance.current, performance.previous].some(
              ({ queriesStatus }) =>
                queriesStatus === 'ok' ||
                queriesStatus === 'limited' ||
                queriesStatus === 'empty'
            )
              ? count(performance.queryCount)
              : missing,
          ],
        }))}
      />
    </div>
  );
}

function SearchPagesTable({
  columns,
  rows,
  onOpen,
}: {
  columns: string[];
  rows: { path: string; cells: ReactNode[] }[];
  onOpen: (path: string) => void;
}) {
  const title = m['admin.traffic.v12.search.pages']();
  return (
    <section className="min-w-0 rounded-xl border p-3 sm:p-4">
      <h2 className="font-semibold">{title}</h2>
      {rows.length ? (
        <Table role="table" aria-label={title} className="block sm:table">
          <TableHeader
            role="rowgroup"
            className="sr-only sm:not-sr-only sm:table-header-group"
          >
            <TableRow role="row">
              {columns.map((column) => (
                <TableHead key={column} scope="col" role="columnheader">
                  {column}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody role="rowgroup" className="block sm:table-row-group">
            {rows.map(({ path, cells }) => (
              <TableRow
                key={path}
                role="row"
                className="grid gap-2 py-3 sm:table-row sm:py-0"
                onClick={(event) => {
                  if (
                    publicPagePath(path) &&
                    event.target instanceof Element &&
                    !event.target.closest('button')
                  ) {
                    onOpen(path);
                  }
                }}
              >
                {cells.map((value, index) => (
                  <TableCell
                    key={columns[index]}
                    role="cell"
                    className="grid grid-cols-[2fr_3fr] gap-2 px-0 py-0 whitespace-normal sm:table-cell sm:px-3 sm:py-3 sm:whitespace-nowrap"
                  >
                    <span
                      aria-hidden="true"
                      className="text-muted-foreground min-w-0 text-xs wrap-anywhere sm:hidden"
                    >
                      {columns[index]}
                    </span>
                    <div className="min-w-0 wrap-anywhere">{value}</div>
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <EmptyTraffic />
      )}
    </section>
  );
}
