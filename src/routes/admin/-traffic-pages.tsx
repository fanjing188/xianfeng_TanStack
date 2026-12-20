import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiGet } from '@/lib/api-client';
import { crawlerGroups, pageInventory } from '@/lib/crawler-report';
import type { CrawlerEventsResponse } from '@/lib/crawler-types';
import { channelKeys, sourceInfo, type Channel } from '@/lib/traffic-channels';
import type { TrafficPagesResponse } from '@/lib/traffic-pages';
import type { TrafficRange } from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import {
  count,
  EmptyTraffic,
  emptyValue,
  ratio,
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
  roomy = false,
}: {
  path: string;
  onOpen?: () => void;
  roomy?: boolean;
}) {
  return publicPagePath(path) && onOpen ? (
    <button
      type="button"
      title={path}
      data-public-page-link
      className={`inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1 text-left text-blue-600 underline-offset-4 hover:text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-blue-400 dark:hover:text-blue-300 ${roomy ? 'min-h-11' : ''}`}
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
function columns() {
  return [
    m['admin.traffic.requests'](),
    m['admin.traffic.humans'](),
    m['admin.traffic.engaged'](),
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
    | 'botSearch'
    | 'botAi'
    | 'other'
  >('requests');
  const total = data.pages.reduce((sum, row) => sum + row.requests, 0);
  const rows = new Map(data.pages.map((r) => [r.pathGroup, r]));
  const paths = new Set([...inventory.map((p) => p.path), ...rows.keys()]);
  const metric = order === 'share' ? 'requests' : order;
  const term = search.trim().toLowerCase();
  const items = [...paths]
    .filter((path) => path.toLowerCase().includes(term))
    .sort(
      (a, b) => (rows.get(b)?.[metric] ?? -1) - (rows.get(a)?.[metric] ?? -1)
    );
  const [requests, humans, engaged, botSearch, botAi, other] = columns();
  const share = m['admin.traffic.directory.requestShare']();
  const names = [requests, share, humans, engaged, botSearch, botAi, other];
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

function observedSourceHours(data: TrafficPagesResponse) {
  const sources = new Map<string, Map<string, number>>();
  for (const { sourceHost, humanTotal, bucket } of data.channelHours) {
    const time =
      data.range === '24h'
        ? bucket.slice(0, 13).replace('T', ' ') + ':00'
        : bucket.slice(0, 10);
    const points = sources.get(sourceHost) ?? new Map<string, number>();
    points.set(time, (points.get(time) ?? 0) + humanTotal);
    sources.set(sourceHost, points);
  }
  return sources;
}

function SourceTrend({ points }: { points?: ReadonlyMap<string, number> }) {
  if (!points?.size) return emptyValue;
  const max = Math.max(...points.values());
  return (
    <span
      className="inline-flex h-5 w-20 items-end gap-px"
      aria-label={m['admin.traffic.directory.observedTrend']()}
      role="img"
    >
      {[...points.entries()].map(([time, value]) => (
        <span
          key={time}
          title={`${time} UTC · ${count(value)}`}
          className="bg-primary/70 min-w-0 flex-1 rounded-t-sm"
          style={{ height: `${(value / max) * 100}%` }}
        />
      ))}
    </span>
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
    'humanTotal' | 'requests' | 'humanEngaged'
  >('humanTotal');
  const [selected, setSelected] = useState<string>();
  const base = data.hours.reduce((sum, r) => sum + r.humanTotal, 0);
  const scope = data.hours[0]?.pathGroup;
  const scopedPath = scope && crawlerGroups.includes(scope) ? scope : undefined;
  const hosts = data.sources.map((r) => ({
    ...r,
    ...sourceInfo(r.sourceHost),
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
  const series = observedSourceHours(data);
  const [requests, humans, engaged, botSearch, botAi, other] = columns();
  const share = m['admin.traffic.reports.part']();
  const metrics = (row: TrafficPagesResponse['sources'][number]) => [
    row.humanTotal,
    ratio(row.humanTotal, base),
    row.requests,
    row.humanEngaged,
    row.botSearch,
    row.botAi,
    row.other,
  ];
  const names = [humans, share, requests, engaged, botSearch, botAi, other];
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
            ]}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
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
          description={`${channelLabels[detail.channel]()} · ${data.range}`}
          close={() => setSelected(undefined)}
        >
          <DirectoryMetrics names={names} values={metrics(detail)} />
          {scopedPath ? (
            <p>
              {m['admin.traffic.reports.scope']()}: <code>{scopedPath}</code>
            </p>
          ) : (
            <p className="text-muted-foreground">
              {m['admin.traffic.directory.noSourcesByPath']()}
            </p>
          )}
          <div className="space-y-2">
            <h3 className="font-semibold">{observed} · UTC</h3>
            {series.has(detail.sourceHost) ? (
              <dl className="divide-y rounded-lg border px-3">
                {[...(series.get(detail.sourceHost) ?? [])]
                  .reverse()
                  .map(([time, value]) => (
                    <div
                      key={time}
                      className="flex justify-between gap-2 py-2 tabular-nums"
                    >
                      <dt>{time}</dt>
                      <dd>{count(value)}</dd>
                    </div>
                  ))}
              </dl>
            ) : (
              <p className="text-muted-foreground">{emptyValue}</p>
            )}
          </div>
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
            e.observedAt.slice(0, 19).replace('T', ' '),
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
