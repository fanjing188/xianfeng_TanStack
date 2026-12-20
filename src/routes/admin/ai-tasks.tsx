import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { ChevronDown, ChevronRight } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { taskTypes } from '@/config/tasks';
import { apiGet, type PageResult } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GuestBadge, UserCell } from '@/components/user-cell';

import { TaskDetailSheet } from './-task-detail';
import {
  taskCodeLabel,
  taskDate,
  taskDuration,
  taskLabel,
  TaskStage,
  TaskStatusBadge,
  taskStatuses,
  taskTypeLabel,
  type TaskRejection,
  type TaskRow,
} from './-task-shared';
import { UserTypeFilter } from './-user-type-filter';

const PAGE_SIZE = 20;
const REFRESH_MS = 15_000;
const VIEWS = ['all_runs', 'anomalous', 'rejections'] as const;
type View = (typeof VIEWS)[number];

type Summary = {
  total: number;
  success: number;
  failed: number;
  running: number;
  stale: number;
  canceled: number;
  anomalous: number;
  credits?: number;
  netCredits?: number;
  unverifiedCredits?: number;
};
type RunList = Summary & {
  items: TaskRow[];
  groups: (Summary &
    Pick<TaskRow, 'typeKey' | 'provider' | 'model' | 'mediaType'>)[];
};
type RejectionList = PageResult<TaskRejection> & { occurrences: number };

const sharedFilters = {
  typeKey: '',
  stage: '',
  from: '',
  until: '',
  search: '',
  userType: '',
};
const runFilters = {
  ...sharedFilters,
  status: '',
  category: '',
  provider: '',
  model: '',
  mediaType: '',
  anomaly: '',
};
const rejectionFilters = { ...sharedFilters, reason: '' };

function queryParams(filters: typeof runFilters | typeof rejectionFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (!value.trim()) continue;
    if (key === 'from' || key === 'until') {
      const date = new Date(value + 'T00:00:00');
      if (key === 'until') date.setDate(date.getDate() + 1);
      if (Number.isFinite(+date) && +date >= 0) params.set(key, String(+date));
    } else params.set(key, value.trim());
  }
  return params.toString();
}

function useDebouncedParams(value: string) {
  const [params, setParams] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setParams(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return params;
}

const rate = (s: Summary) =>
  s.success + s.failed
    ? ((100 * s.success) / (s.success + s.failed)).toFixed(1) + '%'
    : '—';

function Stat({
  label,
  value,
  onClick,
  active,
}: {
  label: string;
  value: number | string | undefined;
  onClick?: () => void;
  active?: boolean;
}) {
  const title = (
    <>
      <span className="text-muted-foreground flex items-center justify-between gap-1 text-xs sm:text-sm">
        {label}
        {onClick && (
          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
        )}
      </span>
      <span className="mt-1 block text-xl font-semibold tabular-nums md:text-2xl">
        {typeof value === 'number' ? value.toLocaleString() : (value ?? '—')}
      </span>
    </>
  );
  const className =
    'min-w-0 rounded-xl border bg-card px-3 py-2.5 text-left md:px-4';
  return onClick ? (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        className,
        'hover:bg-muted/50 cursor-pointer',
        active && 'border-primary bg-primary/5'
      )}
      onClick={onClick}
    >
      {title}
    </button>
  ) : (
    <div className={className}>{title}</div>
  );
}

function RunUser({
  row,
}: {
  row: Pick<TaskRow, 'userId' | 'email' | 'name' | 'userType' | 'guestEmail'>;
}) {
  if (row.userType === 'guest' && row.guestEmail === undefined) {
    return <GuestBadge />;
  }
  return row.userId && (row.email || row.userType === 'guest') ? (
    <UserCell
      userId={row.userId}
      email={row.email}
      name={row.name}
      userType={row.userType}
      guestEmail={row.guestEmail}
    />
  ) : (
    <span className="block max-w-28 truncate" title={row.userId ?? undefined}>
      {row.userId || '—'}
    </span>
  );
}

function RunStatus({ row }: { row: TaskRow }) {
  return (
    <div className="space-y-1">
      <TaskStatusBadge status={row.status} />
      {(row.stage !== row.status || row.progress !== null) && (
        <TaskStage
          stage={row.stage === row.status ? null : row.stage}
          progress={row.progress}
        />
      )}
      {row.errorCode && (
        <p className="text-destructive text-xs">
          {taskCodeLabel(row.errorCode)}
        </p>
      )}
      {(row.stale ||
        (row.anomalous && row.status !== 'failed') ||
        row.anomaly) && (
        <p className="text-xs text-amber-800 dark:text-amber-300">
          {row.stale
            ? m['admin.tasks.stale']()
            : taskCodeLabel(row.anomaly || 'anomaly')}
        </p>
      )}
    </div>
  );
}

function runColumns(select: (row: TaskRow) => void): Column<TaskRow>[] {
  return [
    {
      header: m['admin.tasks.info'](),
      cell: (row) => (
        <div className="min-w-0">
          <button
            type="button"
            aria-label={m['admin.tasks.open_detail']() + ' ' + row.id}
            className="flex max-w-36 cursor-pointer items-center gap-0.5 text-left font-medium hover:underline sm:max-w-44"
            onClick={() => select(row)}
          >
            <span className="truncate">{taskTypeLabel(row.typeKey)}</span>
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
          </button>
          <code
            className="text-muted-foreground block max-w-36 truncate text-xs sm:max-w-44"
            title={row.id}
          >
            {row.id}
          </code>
          <p className="text-muted-foreground text-xs xl:hidden">
            {taskDate(row.createdAt)}
          </p>
          {row.userType === 'guest' && (
            <div className="mt-1 max-w-40 lg:hidden">
              <RunUser row={row} />
            </div>
          )}
        </div>
      ),
    },
    {
      header: m['admin.tasks.status'](),
      className: 'whitespace-normal',
      cell: (row) => <RunStatus row={row} />,
    },
    {
      header: m['admin.tasks.user'](),
      className: 'hidden lg:table-cell',
      cell: (row) => <RunUser row={row} />,
    },
    {
      header: m['admin.tasks.provider'](),
      className: 'hidden md:table-cell whitespace-normal',
      cell: (row) => (
        <>
          <span className="[overflow-wrap:anywhere]">
            {row.provider || '—'}
          </span>
          <p
            className="text-muted-foreground max-w-48 truncate text-xs"
            title={row.model ?? undefined}
          >
            {[row.model, row.mediaType].filter(Boolean).join(' · ')}
          </p>
        </>
      ),
    },
    {
      header: m['admin.tasks.duration'](),
      className: 'hidden lg:table-cell',
      cell: (row) => taskDuration(row),
    },
    {
      header: m['admin.tasks.created'](),
      className: 'hidden xl:table-cell',
      cell: (row) => taskDate(row.createdAt),
    },
  ];
}

const rejectionColumns = (): Column<TaskRejection>[] => [
  {
    header: m['admin.tasks.request_id'](),
    cell: (row) => (
      <>
        <span className="block max-w-32 truncate font-medium">
          {taskTypeLabel(row.typeKey)}
        </span>
        <code
          className="text-muted-foreground block max-w-32 truncate text-xs"
          title={row.id}
        >
          {row.id}
        </code>
        <p className="text-muted-foreground text-xs lg:hidden">
          {taskDate(row.createdAt)}
        </p>
        {row.userType === 'guest' && (
          <div className="mt-1 max-w-40 lg:hidden">
            <RunUser row={row} />
          </div>
        )}
      </>
    ),
  },
  {
    header: m['admin.tasks.reason'](),
    className: 'whitespace-normal',
    cell: (row) => (
      <>
        <p className="font-medium break-all">{taskCodeLabel(row.reason)}</p>
        <p className="text-muted-foreground text-xs">
          {taskCodeLabel(row.stage)}
        </p>
        <p className="text-muted-foreground text-xs sm:hidden">
          {m['admin.tasks.occurrences']()} · {row.occurrences}
        </p>
      </>
    ),
  },
  {
    header: m['admin.tasks.occurrences'](),
    className: 'hidden sm:table-cell',
    cell: (row) => row.occurrences,
  },
  {
    header: m['admin.tasks.user'](),
    className: 'hidden lg:table-cell',
    cell: (row) => <RunUser row={row} />,
  },
  {
    header: m['admin.tasks.duration'](),
    className: 'hidden md:table-cell',
    cell: (row) => (row.durationMs == null ? '—' : row.durationMs + ' ms'),
  },
  {
    header: m['admin.tasks.created'](),
    className: 'hidden lg:table-cell',
    cell: (row) => taskDate(row.createdAt),
  },
];

const selectClass =
  'mt-1 h-8 w-full min-w-0 rounded-md border bg-background px-2 text-sm';

function TaskFilters({
  filters,
  rejection,
  onChange,
  onReset,
}: {
  filters: typeof runFilters | typeof rejectionFilters;
  rejection: boolean;
  onChange: (key: string, value: string) => void;
  onReset: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const types = taskTypes
    .filter((type) => !type.logCategory)
    .map(({ key }) => key);
  if (filters.typeKey && !types.includes(filters.typeKey))
    types.push(filters.typeKey);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-4">
        <label className="min-w-0 text-sm">
          {m['admin.tasks.typeKey']()}
          <select
            className={selectClass}
            value={filters.typeKey}
            onChange={(e) => onChange('typeKey', e.target.value)}
          >
            <option value="">{m['admin.tasks.all']()}</option>
            {types.map((key) => (
              <option key={key} value={key}>
                {taskTypeLabel(key)}
              </option>
            ))}
          </select>
        </label>
        <UserTypeFilter
          value={filters.userType}
          onChange={(value) => onChange('userType', value)}
          className={selectClass}
        />
        {'status' in filters && (
          <label className="min-w-0 text-sm">
            {m['admin.tasks.status']()}
            <select
              className={selectClass}
              value={filters.status}
              onChange={(e) => onChange('status', e.target.value)}
            >
              <option value="">{m['admin.tasks.all']()}</option>
              {[...taskStatuses, 'stale'].map((key) => (
                <option key={key} value={key}>
                  {taskCodeLabel(key)}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button
          type="button"
          variant="outline"
          className="justify-between"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? m['admin.tasks.less']() : m['admin.tasks.more']()}
          <ChevronDown
            aria-hidden="true"
            className={cn('size-4', expanded && 'rotate-180')}
          />
        </Button>
        <Button type="button" variant="ghost" onClick={onReset}>
          {m['admin.tasks.clear']()}
        </Button>
      </div>
      {expanded && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(rejection
            ? ['stage', 'reason', 'from', 'until']
            : [
                'category',
                'stage',
                'provider',
                'model',
                'mediaType',
                'anomaly',
                'from',
                'until',
              ]
          ).map((key) => (
            <label className="min-w-0 text-sm" key={key}>
              {taskLabel(key)}
              <Input
                className="mt-1 min-w-0"
                type={key === 'from' || key === 'until' ? 'date' : 'text'}
                maxLength={191}
                placeholder={
                  key === 'anomaly'
                    ? m['admin.tasks.anomaly_filter']()
                    : undefined
                }
                value={(filters as Record<string, string>)[key] ?? ''}
                onChange={(e) => onChange(key, e.target.value)}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function Tasks() {
  const viewer = useSession().data?.user.id;
  const [selection, select] = useState<{ task: TaskRow; viewer: string }>();
  const [view, setView] = useState<View>('all_runs');
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(runFilters);
  const [rejected, setRejected] = useState(rejectionFilters);
  const [auto, setAuto] = useState(false);
  const refreshMs = auto ? REFRESH_MS : false;
  const isRejected = view === 'rejections';
  const activeFilters = isRejected ? rejected : filters;
  const validDates =
    !activeFilters.from ||
    !activeFilters.until ||
    activeFilters.from <= activeFilters.until;
  const rejectedScope = isRejected
    ? rejected
    : {
        ...rejectionFilters,
        from: filters.from,
        until: filters.until,
        typeKey: filters.typeKey,
        userType: filters.userType,
      };
  const summaryFilters = { ...filters, status: '', anomaly: '' };
  const activeRunParams = queryParams({
    ...filters,
    anomaly:
      view === 'anomalous' && ['', 'none'].includes(filters.anomaly)
        ? 'any'
        : filters.anomaly,
  });
  const summaryParams = queryParams(summaryFilters);
  const activeRejectionParams = queryParams(rejectedScope);
  const runParams = useDebouncedParams(activeRunParams);
  const overviewParams = useDebouncedParams(summaryParams);
  const notAcceptedParams = useDebouncedParams(activeRejectionParams);
  const sameOverview =
    !isRejected && page === 1 && runParams === overviewParams;
  const options = {
    retry: false,
    refetchInterval: refreshMs,
    refetchOnWindowFocus: false,
  } as const;

  const runs = useQuery({
    ...options,
    queryKey: ['admin-task-runs', viewer, runParams, page],
    queryFn: ({ signal }) =>
      apiGet<RunList>(
        '/api/admin/tasks?page=' +
          page +
          '&pageSize=' +
          PAGE_SIZE +
          '&' +
          runParams,
        { signal }
      ),
    enabled:
      !!viewer && !isRejected && validDates && runParams === activeRunParams,
    placeholderData: (previous, prev) =>
      prev?.queryKey[1] === viewer && prev?.queryKey[2] === runParams
        ? keepPreviousData(previous)
        : undefined,
  });
  const overview = useQuery({
    ...options,
    queryKey: ['admin-task-overview', viewer, overviewParams],
    queryFn: ({ signal }) =>
      apiGet<RunList>('/api/admin/tasks?page=1&pageSize=1&' + overviewParams, {
        signal,
      }),
    enabled:
      !!viewer &&
      !sameOverview &&
      overviewParams === summaryParams &&
      (!filters.from || !filters.until || filters.from <= filters.until),
  });
  const rejectionPage = isRejected ? page : 1;
  const rejectionSize = isRejected ? PAGE_SIZE : 1;
  const requests = useQuery({
    ...options,
    queryKey: [
      'admin-task-rejections',
      viewer,
      notAcceptedParams,
      rejectionPage,
      rejectionSize,
    ],
    queryFn: ({ signal }) =>
      apiGet<RejectionList>(
        '/api/admin/tasks/rejections?page=' +
          rejectionPage +
          '&pageSize=' +
          rejectionSize +
          '&' +
          notAcceptedParams,
        { signal }
      ),
    enabled:
      !!viewer && validDates && activeRejectionParams === notAcceptedParams,
    placeholderData: (previous, prev) =>
      prev?.queryKey[1] === viewer && prev?.queryKey[2] === notAcceptedParams
        ? keepPreviousData(previous)
        : undefined,
  });

  const runsSettled = validDates && runParams === activeRunParams;
  const requestsSettled =
    validDates && notAcceptedParams === activeRejectionParams;
  const runData = runsSettled && !runs.isError ? runs.data : undefined;
  const requestData =
    requestsSettled && !requests.isError ? requests.data : undefined;
  const stats = sameOverview
    ? runData
    : overview.isError
      ? undefined
      : overview.data;
  const groups = runData?.groups ?? [];
  const listError = isRejected
    ? requestsSettled && requests.isError
    : runsSettled && runs.isError;

  function switchView(next: View) {
    setPage(1);
    if (next === 'anomalous' && filters.anomaly === 'none') {
      setFilters((current) => ({ ...current, anomaly: '' }));
    }
    setView(next);
  }

  function drill(next: View, status = '') {
    switchView(next);
    if (next !== 'rejections')
      setFilters((current) => ({ ...current, status, anomaly: '' }));
  }

  function changeFilter(key: string, value: string) {
    setPage(1);
    if (isRejected) setRejected((current) => ({ ...current, [key]: value }));
    else {
      if (key === 'anomaly' && value === 'none') setView('all_runs');
      setFilters((current) => ({ ...current, [key]: value }));
    }
  }

  function resetFilters() {
    setPage(1);
    if (isRejected) setRejected(rejectionFilters);
    else setFilters(runFilters);
  }

  return (
    <div className="min-w-0 space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {m['admin.tasks.title']()}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {m['admin.tasks.hint']()}
          </p>
        </div>
        <label
          className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
          title={m['admin.tasks.refresh_interval']()}
        >
          <Switch size="sm" checked={auto} onCheckedChange={setAuto} />
          {m['admin.tasks.auto_refresh']()}
        </label>
      </header>
      <div className="grid grid-cols-3 gap-2 xl:grid-cols-6">
        <Stat
          label={m['admin.tasks.total']()}
          value={stats?.total}
          active={view === 'all_runs' && !filters.status && !filters.anomaly}
          onClick={() => drill('all_runs')}
        />
        <Stat
          label={m['admin.tasks.success']()}
          value={stats?.success}
          active={view === 'all_runs' && filters.status === 'success'}
          onClick={() => drill('all_runs', 'success')}
        />
        <Stat
          label={m['admin.tasks.failed']()}
          value={stats?.failed}
          active={view === 'all_runs' && filters.status === 'failed'}
          onClick={() => drill('all_runs', 'failed')}
        />
        <Stat
          label={m['admin.tasks.stale']()}
          value={stats?.stale}
          active={view === 'all_runs' && filters.status === 'stale'}
          onClick={() => drill('all_runs', 'stale')}
        />
        <Stat
          label={m['admin.tasks.anomalous']()}
          value={stats?.anomalous}
          active={view === 'anomalous'}
          onClick={() => drill('anomalous')}
        />
        <Stat
          label={m['admin.tasks.rejections']()}
          value={requestData?.occurrences}
          active={isRejected}
          onClick={() => drill('rejections')}
        />
      </div>
      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span>
          {m['admin.tasks.running']()} {stats?.running ?? '—'}
        </span>
        <span>
          {m['admin.tasks.rate']()} {stats ? rate(stats) : '—'}
        </span>
        {stats?.netCredits !== undefined && (
          <span>
            {m['admin.tasks.credits_net']()} {stats.netCredits}
          </span>
        )}
        {!!stats?.unverifiedCredits && (
          <span>
            {m['admin.tasks.unknown']()} {stats.unverifiedCredits}
          </span>
        )}
      </div>
      <Tabs
        className="min-w-0 flex-col"
        value={view}
        onValueChange={(value) => switchView(value as View)}
      >
        <TabsList className="h-10 w-full shrink-0 sm:w-fit">
          {VIEWS.map((value) => (
            <TabsTrigger
              key={value}
              value={value}
              className="min-h-7 px-2 sm:px-3"
            >
              {taskLabel(value)}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent
          value={view}
          className="bg-card min-w-0 space-y-4 rounded-xl border p-3 md:p-4"
        >
          <TaskFilters
            filters={activeFilters}
            rejection={isRejected}
            onChange={changeFilter}
            onReset={resetFilters}
          />
          {!validDates && (
            <p role="alert" className="text-destructive">
              {m['admin.tasks.filter_date_invalid']()}
            </p>
          )}
          {listError && (
            <p role="alert" className="text-destructive">
              {m['admin.tasks.error']()}
            </p>
          )}
          {isRejected ? (
            <DataTable
              columns={rejectionColumns()}
              data={requestData?.items ?? []}
              total={requestData?.total ?? 0}
              page={page}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              rowKey={(row) => row.id}
              search={rejected.search}
              onSearchChange={(value) =>
                changeFilter('search', value.slice(0, 500))
              }
              searchPlaceholder={m['admin.tasks.rejection_search']()}
              onRefresh={requestsSettled ? () => requests.refetch() : undefined}
              loading={
                validDates &&
                (!requestsSettled || requests.isFetching || requests.isPending)
              }
              emptyText={m['admin.tasks.rejection_empty']()}
            />
          ) : (
            <DataTable
              columns={runColumns((task) => {
                if (viewer) select({ task, viewer });
              })}
              data={runData?.items ?? []}
              total={runData?.total ?? 0}
              page={page}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              rowKey={(row) => row.id}
              search={filters.search}
              onSearchChange={(value) =>
                changeFilter('search', value.slice(0, 500))
              }
              searchPlaceholder={m['admin.tasks.search']()}
              onRefresh={
                runsSettled
                  ? () =>
                      Promise.all([
                        runs.refetch(),
                        ...(!sameOverview ? [overview.refetch()] : []),
                        requests.refetch(),
                      ])
                  : undefined
              }
              loading={
                validDates &&
                (!runsSettled || runs.isFetching || runs.isPending)
              }
              emptyText={m['admin.tasks.empty']()}
            />
          )}
        </TabsContent>
      </Tabs>
      {!isRejected && groups.length > 0 && (
        <details className="group rounded-xl border px-4 py-3">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2 font-medium">
              <ChevronRight
                aria-hidden="true"
                className="size-4 group-open:rotate-90"
              />
              {m['admin.tasks.groups']()}
            </span>
            {runData && (
              <span className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
                <span>
                  {m['admin.tasks.running']()} {runData.running}
                </span>
                <span>
                  {m['admin.tasks.rate']()} {rate(runData)}
                </span>
                {runData.credits !== undefined && (
                  <span>
                    {m['admin.tasks.credits_listed']()} {runData.credits}
                  </span>
                )}
                {runData.netCredits !== undefined && (
                  <span>
                    {m['admin.tasks.credits_net']()} {runData.netCredits}
                  </span>
                )}
                {!!runData.unverifiedCredits && (
                  <span>
                    {m['admin.tasks.unknown']()} {runData.unverifiedCredits}
                  </span>
                )}
              </span>
            )}
          </summary>
          <div className="mt-3 max-h-64 overflow-y-auto">
            {groups.map(({ typeKey, provider, model, mediaType, ...group }) => (
              <button
                key={JSON.stringify([typeKey, provider, model, mediaType])}
                type="button"
                className="hover:bg-muted flex w-full cursor-pointer flex-wrap justify-between gap-2 border-t py-2 text-left text-sm [overflow-wrap:anywhere]"
                onClick={() => {
                  setPage(1);
                  setFilters((current) => ({
                    ...current,
                    typeKey,
                    provider: provider ?? '',
                    model: model ?? '',
                    mediaType: mediaType ?? '',
                  }));
                }}
              >
                <span>
                  {[taskTypeLabel(typeKey), provider, model, mediaType]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <span>
                  {m['admin.tasks.total']()} {group.total} ·{' '}
                  {m['admin.tasks.failed']()} {group.failed} ·{' '}
                  {m['admin.tasks.rate']()} {rate(group)}
                </span>
              </button>
            ))}
          </div>
        </details>
      )}
      <TaskDetailSheet
        task={selection?.viewer === viewer ? selection?.task : undefined}
        viewer={viewer}
        refreshMs={refreshMs}
        onClose={() => select(undefined)}
      />
    </div>
  );
}

export const Route = createFileRoute('/admin/ai-tasks')({ component: Tasks });
