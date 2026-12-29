import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiGet } from '@/lib/api-client';
import { crawlerGroups, pageInventory } from '@/lib/crawler-report';
import type { CrawlerEventsResponse } from '@/lib/crawler-types';
import { channelKeys, sourceInfo, type Channel } from '@/lib/traffic-channels';
import {
  sourceTimelines,
  type SourcePoint,
  type TrafficPagesResponse,
} from '@/lib/traffic-pages';
import type { TrafficRange } from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import {
  count,
  EmptyTraffic,
  emptyValue,
  ratio,
  TrafficRateChange,
  TrafficTable,
} from './-traffic-charts';
import {
  DirectoryDetail,
  directoryLink,
  DirectoryMetrics,
  DirectorySearch,
  DirectorySort,
} from './-traffic-directory';
import { channelLabels, SourceName } from './-traffic-source';
import {
  rangeLabels,
  toolbarControls,
  toolbarSelect,
  TrafficToolControls,
} from './-traffic-toolbar';

const inventory = pageInventory();
const publicScopes = inventory.filter((page) => page.section !== 'unmapped');

export function publicPagePath(path: string) {
  return inventory.some((page) => page.path === path) ? path : '';
}

export function PublicPageLink({
  path,
  onOpen,
}: {
  path: string;
  onOpen?: () => void;
}) {
  return publicPagePath(path) && onOpen ? (
    <button
      type="button"
      title={path}
      data-public-page-link
      className={`inline-flex min-h-8 max-w-full min-w-0 cursor-pointer items-center gap-1 text-left text-blue-600 underline-offset-4 hover:text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-blue-400 dark:hover:text-blue-300`}
      onClick={onOpen}
    >
      <code className="min-w-0 truncate">{path}</code>
    </button>
  ) : (
    <code
      className="block max-w-xs truncate"
      title={
        publicPagePath(path) ? path : m['admin.traffic.directory.noDrilldown']()
      }
    >
      {path || emptyValue}
    </code>
  );
}

export function publicReportGroup(group: string) {
  return publicScopes.some((page) => page.path === group) ? group : '';
}

export function ScopeSelect({
  group,
  onGroup,
  required = false,
  reportOnly = false,
}: {
  group: string;
  onGroup: (path: string) => void;
  required?: boolean;
  reportOnly?: boolean;
}) {
  return (
    <select
      className={`${toolbarSelect} w-52 max-w-full font-mono`}
      aria-label={m['admin.traffic.reports.scope']()}
      value={group}
      onChange={(e) => onGroup(e.target.value)}
    >
      {!required && (
        <option value="">{m['admin.traffic.reports.all']()}</option>
      )}
      {(reportOnly ? publicScopes : inventory).map((p) => (
        <option key={p.path} value={p.path}>
          {p.path}
        </option>
      ))}
    </select>
  );
}
// Missing observations and bot-only rows sort after a measured zero rate.
function engagement(row?: { humanTotal: number; humanEngaged: number }) {
  return row?.humanTotal ? row.humanEngaged / row.humanTotal : -1;
}

function columns() {
  return [
    m['admin.traffic.requests'](),
    m['admin.traffic.humans'](),
    m['admin.traffic.engaged'](),
    m['admin.traffic.engagement_rate'](),
    m['admin.traffic.class.bot_search'](),
    m['admin.traffic.class.bot_ai'](),
    m['admin.traffic.reports.other'](),
  ];
}
function counts(
  row?:
    | TrafficPagesResponse['pages'][number]
    | TrafficPagesResponse['sources'][number]
) {
  return row
    ? [
        row.requests,
        row.humanTotal,
        row.humanEngaged,
        ratio(row.humanEngaged, row.humanTotal),
        row.botSearch,
        row.botAi,
        row.other,
      ]
    : columns().map(() => emptyValue);
}
export function PagesTable({
  data,
  choose,
  toolbarTarget,
}: {
  toolbarTarget?: HTMLElement | null;
  data: TrafficPagesResponse;
  choose: (s: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState<
    | 'requests'
    | 'share'
    | 'humanTotal'
    | 'humanEngaged'
    | 'engagement'
    | 'botSearch'
    | 'botAi'
    | 'other'
  >('requests');
  const total = data.pages.reduce((sum, row) => sum + row.requests, 0);
  const rows = new Map(data.pages.map((r) => [r.pathGroup, r]));
  const paths = new Set([...inventory.map((p) => p.path), ...rows.keys()]);
  const metric = order === 'share' ? 'requests' : order;
  const term = search.trim().toLowerCase();
  const score = (path: string) => {
    const row = rows.get(path);
    return metric === 'engagement' ? engagement(row) : (row?.[metric] ?? -1);
  };
  const items = [...paths]
    .filter((path) => path.toLowerCase().includes(term))
    .sort((a, b) => score(b) - score(a));
  const [requests, humans, engaged, rate, botSearch, botAi, other] = columns();
  const share = m['admin.traffic.directory.requestShare']();
  const names = [
    requests,
    share,
    humans,
    engaged,
    rate,
    botSearch,
    botAi,
    other,
  ];
  const values = (path: string) => {
    const row = rows.get(path);
    const [requests, ...rest] = counts(row);
    return [requests, row ? ratio(row.requests, total) : emptyValue, ...rest];
  };
  return (
    <div className="min-w-0 space-y-3">
      <TrafficToolControls target={toolbarTarget}>
        <div className={toolbarControls}>
          <DirectorySearch
            label={m['admin.traffic.directory.pageSearch']()}
            value={search}
            change={setSearch}
          />
          <DirectorySort
            label={m['admin.traffic.directory.pageSort']()}
            order={order}
            change={setOrder}
            options={[
              ['requests', requests],
              ['share', share],
              ['humanTotal', humans],
              ['humanEngaged', engaged],
              ['engagement', rate],
              ['botSearch', botSearch],
              ['botAi', botAi],
              ['other', other],
            ]}
          />
        </div>
      </TrafficToolControls>
      <p className="text-muted-foreground text-xs">
        {m['admin.traffic.directory.pageTotal']({
          count: count(inventory.length),
        })}
      </p>
      {items.length ? (
        <TrafficTable
          title={m['admin.traffic.directory.allPages']()}
          numeric={names.map((_, i) => i + 1)}
          columns={[m['admin.traffic.reports.name'](), ...names]}
          rows={items.map((path) => ({
            key: path,
            cells: [
              <PublicPageLink path={path} onOpen={() => choose(path)} />,
              ...values(path),
            ],
          }))}
        />
      ) : (
        <p
          role="status"
          className="text-muted-foreground rounded-lg border p-4 text-sm"
        >
          {m['admin.traffic.directory.noPages']()}
        </p>
      )}
    </div>
  );
}
type SourceDirectoryProps = {
  data: TrafficPagesResponse;
  initialChannel?: Channel;
  toolbarTarget?: HTMLElement | null;
};

export function SourceTable(props: SourceDirectoryProps) {
  return <SourceDirectory key={props.initialChannel ?? ''} {...props} />;
}

function SourceTrend({ points }: { points?: SourcePoint[] }) {
  if (!points?.length) return emptyValue;
  const max = Math.max(1, ...points.map(({ value }) => value ?? 0));
  return (
    <span
      className="inline-flex h-5 w-20 items-end gap-px"
      aria-label={m['admin.traffic.directory.observedTrend']()}
      role="img"
    >
      {points.map(({ bucket, value, ongoing }) => (
        <span
          key={bucket}
          title={`${bucket.slice(0, 16).replace('T', ' ')} UTC · ${value === undefined ? emptyValue : count(value)}`}
          className={`min-w-0 flex-1 rounded-t-sm ${ongoing ? 'bg-sky-600/40' : 'bg-sky-600/80'}`}
          style={{ height: value ? `max(2px, ${(value / max) * 100}%)` : 0 }}
        />
      ))}
    </span>
  );
}

function SourceHistory({
  points,
  hourly,
}: {
  points: SourcePoint[];
  hourly: boolean;
}) {
  return (
    <div
      data-source-history
      className="min-w-0 overflow-hidden rounded-lg border"
    >
      <TrafficTable
        embedded
        title={m['admin.traffic.directory.observedTrend']()}
        numeric={[1, 2]}
        columns={[
          m['admin.traffic.directory.time'](),
          m['admin.traffic.humans'](),
          hourly
            ? m['admin.traffic.directory.hourChange']()
            : m['admin.traffic.directory.dayChange'](),
        ]}
        rows={points
          .slice()
          .reverse()
          .map(({ bucket, value, previous, ongoing }) => ({
            key: bucket,
            cells: [
              <time dateTime={bucket} title={bucket}>
                {hourly
                  ? bucket.slice(5, 16).replace('T', ' ')
                  : bucket.slice(0, 10)}
              </time>,
              value ?? emptyValue,
              ongoing ? (
                <span className="text-muted-foreground text-xs">
                  {m['admin.traffic.directory.ongoing']()}
                </span>
              ) : value === undefined ? (
                emptyValue
              ) : (
                <TrafficRateChange current={value} previous={previous} />
              ),
            ],
          }))}
      />
    </div>
  );
}

function SourceDirectory({
  data,
  initialChannel,
  toolbarTarget,
}: SourceDirectoryProps) {
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState<Channel | ''>(initialChannel ?? '');
  const [order, setOrder] = useState<
    'humanTotal' | 'requests' | 'humanEngaged' | 'engagement'
  >('humanTotal');
  const [selected, setSelected] = useState<string>();
  const base = data.hours.reduce((sum, r) => sum + r.humanTotal, 0);
  const scope = data.hours[0]?.pathGroup;
  const scopedPath = scope && crawlerGroups.includes(scope) ? scope : undefined;
  const hosts = data.sources.map((r) => ({
    ...r,
    ...sourceInfo(r.sourceHost),
    engagement: engagement(r),
  }));
  const items = hosts
    .filter(
      (r) =>
        (!channel || channel === r.channel) &&
        `${r.label} ${r.sourceHost} ${channelLabels[r.channel]()}`
          .toLowerCase()
          .includes(search.trim().toLowerCase())
    )
    .sort(
      (a, b) => b[order] - a[order] || a.sourceHost.localeCompare(b.sourceHost)
    );
  const detail = hosts.find((row) => row.sourceHost === selected);
  const series = useMemo(() => sourceTimelines(data), [data]);
  const [requests, humans, engaged, rate, botSearch, botAi, other] = columns();
  const share = m['admin.traffic.reports.part']();
  const metrics = (row: TrafficPagesResponse['sources'][number]) => [
    row.humanTotal,
    ratio(row.humanTotal, base),
    row.requests,
    row.humanEngaged,
    ratio(row.humanEngaged, row.humanTotal),
    row.botSearch,
    row.botAi,
    row.other,
  ];
  const names = [
    humans,
    share,
    requests,
    engaged,
    rate,
    botSearch,
    botAi,
    other,
  ];
  const observed = m['admin.traffic.directory.observedTrend']();
  return (
    <div className="min-w-0 space-y-3">
      <TrafficToolControls target={toolbarTarget}>
        <div className={toolbarControls}>
          <select
            aria-label={m['admin.traffic.reports.channel']()}
            className={toolbarSelect}
            value={channel}
            onChange={(event) => {
              const choice = channelKeys.find(
                (key) => key === event.target.value
              );
              setChannel(choice ?? '');
            }}
          >
            <option value="">{m['admin.traffic.reports.allChannels']()}</option>
            {channelKeys.map((key) => (
              <option key={key} value={key}>
                {channelLabels[key]()}
              </option>
            ))}
          </select>
          <DirectorySearch
            label={m['admin.traffic.directory.sourceSearch']()}
            value={search}
            change={setSearch}
          />
          <DirectorySort
            label={m['admin.traffic.directory.sourceSort']()}
            order={order}
            change={setOrder}
            options={[
              ['humanTotal', humans],
              ['requests', requests],
              ['humanEngaged', engaged],
              ['engagement', rate],
            ]}
          />
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setSearch('');
              setChannel('');
              setOrder('humanTotal');
            }}
          >
            {m['admin.traffic.directory.reset']()}
          </Button>
        </div>
      </TrafficToolControls>
      {data.sourcesTruncated && (
        <p className="text-muted-foreground text-xs">
          {m['admin.traffic.reports.truncated']()}
        </p>
      )}
      <div
        className="flex flex-wrap gap-x-3 gap-y-1 text-sm"
        aria-live="polite"
      >
        <strong>
          {m['admin.traffic.directory.sourceTotal']({
            count: count(items.length),
          })}
        </strong>
        <span className="text-muted-foreground tabular-nums">
          {humans}{' '}
          {count(items.reduce((sum, item) => sum + item.humanTotal, 0))} /{' '}
          {count(base)}
        </span>
      </div>
      {items.length ? (
        <TrafficTable
          title={m['admin.traffic.reports.sources']()}
          numeric={names.map((_, i) => i + 2)}
          columns={[
            m['admin.traffic.reports.host'](),
            m['admin.traffic.reports.channel'](),
            ...names,
            scopedPath ? m['admin.traffic.reports.scope']() : observed,
          ]}
          rows={items.map((r) => ({
            key: r.sourceHost,
            cells: [
              <button
                type="button"
                className={`${directoryLink} max-w-full`}
                aria-haspopup="dialog"
                onClick={() => setSelected(r.sourceHost)}
              >
                <SourceName host={r.sourceHost} />
              </button>,
              channelLabels[r.channel](),
              ...metrics(r),
              scopedPath ? (
                <code>{scopedPath}</code>
              ) : (
                <SourceTrend points={series.get(r.sourceHost)} />
              ),
            ],
          }))}
        />
      ) : (
        <p
          role="status"
          className="text-muted-foreground rounded-lg border p-4 text-sm"
        >
          {m['admin.traffic.directory.noSources']()}
        </p>
      )}
      {detail && (
        <DirectoryDetail
          title={<SourceName host={detail.sourceHost} />}
          description={[
            channelLabels[detail.channel](),
            rangeLabels[data.range](),
            scopedPath,
          ]
            .filter(Boolean)
            .join(' · ')}
          close={() => setSelected(undefined)}
        >
          {detail.humanTotal > 0 ? (
            <DirectoryMetrics
              names={[humans, share, engaged, rate]}
              values={[
                detail.humanTotal,
                ratio(detail.humanTotal, base),
                detail.humanEngaged,
                ratio(detail.humanEngaged, detail.humanTotal),
              ]}
            />
          ) : (
            <DirectoryMetrics
              names={[requests, botSearch, botAi, other]}
              values={[
                detail.requests,
                detail.botSearch,
                detail.botAi,
                detail.other,
              ]}
            />
          )}
          {series.has(detail.sourceHost) ? (
            <SourceHistory
              points={series.get(detail.sourceHost) ?? []}
              hourly={data.range === 'today' || data.range === '24h'}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              {m['admin.traffic.directory.noHistory']()}
            </p>
          )}
        </DirectoryDetail>
      )}
    </div>
  );
}
export function Observations({
  range,
  group,
  refresh,
}: {
  range: TrafficRange;
  group: string;
  refresh: number;
}) {
  const [{ page, asOf }, set] = useState<{ page: number; asOf?: string }>({
    page: 1,
  });
  const query = useQuery({
    queryKey: [
      'admin-traffic',
      'observations',
      range,
      group,
      refresh,
      page,
      asOf,
    ],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        range,
        view: 'timeline',
        page: String(page),
        pageSize: '25',
      });
      if (group) params.set('group', group);
      if (asOf) params.set('asOf', asOf);
      return apiGet<CrawlerEventsResponse>(
        `/api/admin/analytics/traffic/bots?${params}`,
        { signal }
      );
    },
    retry: false,
  });
  const data = query.data;
  if (query.isError)
    return (
      <div role="alert">
        {m['admin.traffic.load_error']()}{' '}
        <Button type="button" onClick={() => void query.refetch()}>
          {m['admin.traffic.retry']()}
        </Button>
      </div>
    );
  if (!data) return <p role="status">{m['admin.traffic.loading']()}</p>;
  if (!data.enabled)
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {m['admin.traffic.crawler.events_disabled']()}
      </p>
    );
  const hasDuration = data.items.some((item) => item.durationMs != null);
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-xs">
        {m['admin.traffic.reports.count']()}: {count(data.total)}{' '}
        {data.dropped || data.failed ? m['admin.traffic.reports.gaps']() : null}
      </p>
      <TrafficTable
        embedded
        numeric={hasDuration ? [3, 4] : [3]}
        title={m['admin.traffic.reports.events']()}
        columns={[
          m['admin.traffic.reports.when'](),
          m['admin.traffic.bot_family'](),
          m['admin.traffic.reports.name'](),
          m['admin.traffic.reports.http'](),
          ...(hasDuration ? ['ms'] : []),
          m['admin.traffic.reports.identity'](),
        ]}
        rows={data.items.map((e) => ({
          key: e.id,
          cells: [
            <time dateTime={e.observedAt} title={e.observedAt}>
              {e.observedAt
                .slice(range === 'today' ? 11 : 5, 19)
                .replace('T', ' ')}
            </time>,
            e.family,
            e.safePath,
            e.method + ' ' + e.statusCode,
            ...(hasDuration ? [e.durationMs ?? emptyValue] : []),
            e.proof,
          ],
        }))}
      />
      {data.total > data.pageSize && (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            disabled={page === 1}
            onClick={() => set({ page: page - 1, asOf: data.asOf })}
          >
            {m['admin.traffic.reports.back']()}
          </Button>
          {page} / {Math.ceil(data.total / data.pageSize)}
          <Button
            type="button"
            disabled={page * data.pageSize >= data.total}
            onClick={() => set({ page: page + 1, asOf: data.asOf })}
          >
            {m['admin.traffic.reports.more']()}
          </Button>
        </div>
      )}
    </div>
  );
}
