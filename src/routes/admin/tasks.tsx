import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import {
  ChartColumn,
  ChevronRight,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { userTaskTypes, validTaskRunId } from '@/config/tasks';
import { apiGet, type PageResult } from '@/lib/api-client';
import { taskEntryLabel, taskReference, taskTitle } from '@/lib/task-labels';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { getLocale as getUiLocale } from '@/paraglide/runtime.js';
import { useDialogFocus } from '@/hooks/use-dialog-focus';
import { DialogContent } from '@/blocks/admin-dialog';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GuestBadge, UserCell } from '@/components/user-cell';

import { TaskDetailSheet } from './-task-detail';
import { AdminDetailDialog } from './-task-event';
import {
  campaignLabel,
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
  value: number | undefined;
  onClick: () => void;
  active: boolean;
}) {
  const number = value?.toLocaleString(getUiLocale()) ?? '—';
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'bg-card hover:bg-muted/50 min-w-0 cursor-pointer rounded-xl border px-2 py-2 text-left sm:px-4',
        active && 'border-primary bg-primary/5'
      )}
    >
      <span className="text-muted-foreground flex items-center justify-between gap-1 text-xs sm:text-sm">
        {label}
        <ChevronRight
          aria-hidden="true"
          className="hidden size-3.5 shrink-0 sm:block"
        />
      </span>
      <span
        title={number}
        className="mt-1 block truncate text-lg font-semibold tabular-nums md:text-2xl"
      >
        {number}
      </span>
    </button>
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
            aria-description={taskTitle(row.id, row.typeKey, row.mediaType)}
            title={row.id}
            className="group focus-visible:ring-ring grid min-h-11 max-w-40 cursor-pointer content-center gap-1 rounded-md text-left outline-none focus-visible:ring-2 sm:max-w-52"
            onClick={() => select(row)}
          >
            <span className="truncate font-semibold">
              {taskTypeLabel(row.typeKey, row.mediaType)}
            </span>
            <span className="flex flex-wrap items-center gap-x-2 text-xs">
              <code className="text-muted-foreground">
                {taskReference(row.id)}
              </code>
              <span className="text-primary inline-flex items-center font-medium underline-offset-4 group-hover:underline">
                {m['admin.tasks.open_detail']()}
                <ChevronRight aria-hidden="true" className="size-3.5" />
              </span>
            </span>
          </button>
          <div className="text-muted-foreground my-1 max-w-40 space-y-0.5 text-xs leading-relaxed wrap-anywhere whitespace-normal sm:max-w-60">
            <p>
              {row.entry
                ? taskEntryLabel(row.entry)
                : row.source
                  ? taskCodeLabel(row.source)
                  : m['admin.tasks.entry_unknown']()}
            </p>
            {row.entry?.campaign && (
              <p className="text-foreground">
                {m['admin.tasks.campaign']()} ·{' '}
                {campaignLabel(row.entry.campaign.name)}
              </p>
            )}
            {row.entry?.page && (
              <p>
                {m['admin.tasks.submitted_from']()} · {row.entry.page}
              </p>
            )}
          </div>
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
  anomalous,
  onChange,
  onReset,
}: {
  filters: typeof runFilters | typeof rejectionFilters;
  rejection: boolean;
  anomalous: boolean;
  onChange: (key: string, value: string) => void;
  onReset: () => void;
}) {
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const dialogFocus = useDialogFocus();
  const extraKeys = rejection
    ? ['stage', 'reason', 'from', 'until']
    : [
        'category',
        'stage',
        'provider',
        'model',
        'mediaType',
        ...(anomalous ? ['anomaly'] : []),
        'from',
        'until',
      ];
  const current: Record<string, string> = filters;
  const applied = extraKeys.filter((key) => current[key]?.trim());
  const invalidRange =
    !!draft?.from && !!draft.until && draft.from > draft.until;
  const types = userTaskTypes().map(({ key }) => key);
  return (
    <div className="space-y-2">
      <div className="grid min-w-0 grid-cols-2 items-end gap-3 lg:grid-cols-4">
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
              {['running', ...taskStatuses, 'stale'].map((key) => (
                <option key={key} value={key}>
                  {taskCodeLabel(key)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          <Dialog
            open={!!draft}
            onOpenChange={(open) => setDraft(open ? { ...filters } : null)}
          >
            <DialogTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  className="min-w-0 gap-1 px-2 text-xs sm:text-sm"
                />
              }
            >
              <SlidersHorizontal aria-hidden className="hidden sm:block" />
              {m['admin.tasks.more']()}
              {applied.length > 0 && <span>({applied.length})</span>}
            </DialogTrigger>
            {draft && (
              <DialogContent
                {...dialogFocus}
                aria-describedby={undefined}
                className="flex max-h-[90dvh] flex-col sm:max-w-xl"
              >
                <DialogTitle className="pr-8">
                  {m['admin.tasks.more']()}
                </DialogTitle>
                <div className="-mx-1 grid min-h-0 grid-cols-1 gap-3 overflow-y-auto overscroll-contain p-1 sm:grid-cols-2">
                  {extraKeys.map((key) => (
                    <label className="min-w-0 text-sm" key={key}>
                      {taskLabel(key)}
                      <Input
                        className="mt-1 min-w-0"
                        type={
                          key === 'from' || key === 'until' ? 'date' : 'text'
                        }
                        maxLength={191}
                        placeholder={
                          key === 'anomaly'
                            ? m['admin.tasks.anomaly_filter']()
                            : undefined
                        }
                        value={draft[key] ?? ''}
                        onChange={(e) =>
                          setDraft({ ...draft, [key]: e.target.value })
                        }
                      />
                    </label>
                  ))}
                </div>
                {invalidRange && (
                  <p role="alert" className="text-destructive">
                    {m['admin.tasks.filter_date_invalid']()}
                  </p>
                )}
                <DialogFooter>
                  <Button variant="outline" onClick={() => setDraft(null)}>
                    {m['common.confirm.cancel']()}
                  </Button>
                  <Button
                    disabled={invalidRange}
                    onClick={() => {
                      for (const key of extraKeys) {
                        if (draft[key] !== current[key])
                          onChange(key, draft[key]);
                      }
                      setDraft(null);
                    }}
                  >
                    {m['admin.tasks.apply_filters']()}
                  </Button>
                </DialogFooter>
              </DialogContent>
            )}
          </Dialog>
          <Button
            type="button"
            aria-label={m['admin.tasks.clear']()}
            title={m['admin.tasks.clear']()}
            variant="ghost"
            className="shrink-0 px-2"
            onClick={onReset}
          >
            <RotateCcw aria-hidden className="xl:hidden" />
            <span className="hidden xl:inline">{m['admin.tasks.clear']()}</span>
          </Button>
        </div>
      </div>
      {applied.length > 0 && (
        <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs wrap-anywhere">
          {applied.map((key) => (
            <span key={key}>
              {taskLabel(key)} · {current[key]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Tasks() {
  const userId = useSession().data?.user.id;
  const { taskAccess } = Route.useRouteContext();
  const viewer =
    userId && taskAccess.scope
      ? JSON.stringify([userId, taskAccess.scope])
      : undefined;
  const { taskId } = Route.useSearch();
  const navigate = Route.useNavigate();
  function showTask(id?: string) {
    void navigate({
      search: id ? { taskId: id } : {},
      replace: true,
      resetScroll: false,
    });
  }
  const [view, setView] = useState<View>('all_runs');
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ ...runFilters, reason: '' });
  const [auto, setAuto] = useState(false);
  const refreshMs = auto ? REFRESH_MS : false;
  const isRejected = taskAccess.rejections && view === 'rejections';
  // Only type, identity and dates have the same meaning before and after acceptance.
  const scope = {
    typeKey: filters.typeKey,
    userType: filters.userType,
    from: filters.from,
    until: filters.until,
  };
  const rejected = {
    ...rejectionFilters,
    ...scope,
    ...(isRejected && {
      search: filters.search,
      stage: filters.stage,
      reason: filters.reason,
    }),
  };
  const activeFilters = isRejected ? rejected : filters;
  const validDates = !scope.from || !scope.until || scope.from <= scope.until;
  const summaryFilters = isRejected
    ? { ...runFilters, ...scope }
    : { ...filters, status: '', anomaly: '' };
  const activeRunParams = queryParams({
    ...summaryFilters,
    status: isRejected ? '' : filters.status,
    anomaly: view === 'anomalous' ? filters.anomaly.trim() || 'any' : '',
  });
  const summaryParams = queryParams(summaryFilters);
  const activeRejectionParams = queryParams(rejected);
  const runParams = useDebouncedParams(activeRunParams);
  const overviewParams = useDebouncedParams(summaryParams);
  const notAcceptedParams = useDebouncedParams(activeRejectionParams);
  const sameOverview =
    !isRejected && page === 1 && runParams === overviewParams;
  const options = {
    gcTime: 0,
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
      validDates,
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
      !!viewer &&
      taskAccess.rejections &&
      validDates &&
      activeRejectionParams === notAcceptedParams,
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
    : overview.isError || overviewParams !== summaryParams || !validDates
      ? undefined
      : overview.data;
  const groups = runData?.groups ?? [];
  const listError = isRejected
    ? requestsSettled && requests.isError
    : runsSettled && runs.isError;

  const counts = {
    all_runs: stats?.total,
    anomalous: stats?.anomalous,
    rejections: requestData?.occurrences,
  };

  function switchView(next: View, status = '') {
    setPage(1);
    setFilters((current) => ({
      ...(isRejected !== (next === 'rejections')
        ? { ...runFilters, reason: '', ...scope }
        : current),
      status,
      anomaly: '',
    }));
    setView(next);
  }

  function changeFilter(key: string, value: string) {
    setPage(1);
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function resetFilters() {
    setPage(1);
    setFilters({ ...runFilters, reason: '' });
  }

  return (
    <div className="min-w-0 space-y-3 p-4 md:space-y-4 md:p-6">
      <header className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {m['admin.tasks.title']()}
        </h1>
        <p className="text-muted-foreground col-span-2 row-start-2 text-sm">
          {m['admin.tasks.hint']()}
        </p>
        <label
          className="col-start-2 row-start-1 flex items-center gap-2 py-2 text-sm"
          title={m['admin.tasks.refresh_interval']()}
        >
          <Switch size="sm" checked={auto} onCheckedChange={setAuto} />
          {m['admin.tasks.auto_refresh']()}
        </label>
      </header>
      <div className="grid grid-cols-4 gap-2">
        {(['running', 'success', 'failed', 'canceled'] as const).map(
          (status) => (
            <Stat
              key={status}
              label={taskLabel(status)}
              value={stats?.[status]}
              active={view === 'all_runs' && filters.status === status}
              onClick={() =>
                switchView(
                  'all_runs',
                  view === 'all_runs' && filters.status === status ? '' : status
                )
              }
            />
          )
        )}
      </div>
      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <button
          type="button"
          className="hover:text-foreground cursor-pointer underline underline-offset-4"
          aria-pressed={view === 'anomalous' && filters.status === 'stale'}
          onClick={() => switchView('anomalous', 'stale')}
        >
          {m['admin.tasks.stale']()} {stats?.stale ?? '—'}
        </button>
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
        <TabsList className="w-full shrink-0 group-data-horizontal/tabs:h-auto lg:w-fit">
          {VIEWS.filter(
            (value) => value !== 'rejections' || taskAccess.rejections
          ).map((value) => (
            <TabsTrigger
              key={value}
              value={value}
              aria-label={taskLabel(value)}
              aria-description={counts[value]?.toLocaleString(getUiLocale())}
              onClick={() => {
                if (value === view) switchView(value);
              }}
              className="min-h-9 min-w-0 flex-col gap-0 px-1 text-xs sm:text-sm lg:flex-none lg:flex-row lg:gap-2 lg:px-3"
            >
              {taskLabel(value)}
              <span
                aria-hidden
                className="max-w-full text-xs font-medium break-all whitespace-normal tabular-nums"
              >
                {counts[value]?.toLocaleString(getUiLocale()) ?? '—'}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent
          value={view}
          className="bg-card min-w-0 space-y-4 rounded-xl border p-3 md:p-4"
        >
          {view !== 'all_runs' && (
            <p className="text-muted-foreground text-xs leading-relaxed">
              {isRejected
                ? m['admin.tasks.rejection_scope']()
                : m['admin.tasks.anomaly_scope']()}
            </p>
          )}
          <TaskFilters
            filters={activeFilters}
            rejection={isRejected}
            anomalous={view === 'anomalous'}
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
                if (viewer) showTask(task.id);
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
                        ...(taskAccess.rejections ? [requests.refetch()] : []),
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
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <AdminDetailDialog
            title={m['admin.tasks.groups']()}
            trigger={
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-9 whitespace-normal"
              >
                <ChartColumn aria-hidden />
                {m['admin.tasks.groups']()}
              </Button>
            }
          >
            <div className="min-w-0 divide-y">
              {groups.map(
                ({ typeKey, provider, model, mediaType, ...group }) => (
                  <DialogClose
                    key={JSON.stringify([typeKey, provider, model, mediaType])}
                    type="button"
                    className="hover:bg-muted flex w-full cursor-pointer flex-wrap justify-between gap-2 rounded-md px-2 py-3 text-left text-sm [overflow-wrap:anywhere]"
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
                      {[
                        taskTypeLabel(typeKey, mediaType),
                        provider,
                        model,
                        mediaType,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <span>
                      {m['admin.tasks.total']()} {group.total} ·{' '}
                      {m['admin.tasks.failed']()} {group.failed} ·{' '}
                      {m['admin.tasks.rate']()} {rate(group)}
                    </span>
                  </DialogClose>
                )
              )}
            </div>
          </AdminDetailDialog>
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
        </div>
      )}
      <TaskDetailSheet
        taskId={taskId}
        viewer={viewer}
        refreshMs={refreshMs}
        onClose={() => showTask()}
      />
    </div>
  );
}

const checkTaskAccess = createServerFn().handler(async () => {
  const { getRequest, setResponseHeaders } =
    await import('@tanstack/react-start/server');
  const { resolveAdminPage, adminPageHeaders } =
    await import('@/server/admin/page-access');
  const { getAdminPanelPath } = await import('@/config/admin-panel');
  setResponseHeaders(new Headers(adminPageHeaders));
  const result = await resolveAdminPage(
    getRequest(),
    getAdminPanelPath() + '/tasks'
  );
  return result.access === 'allowed'
    ? result.taskAccess
    : { scope: '', logs: false, rejections: false };
});
export const Route = createFileRoute('/admin/tasks')({
  beforeLoad: async () => ({ taskAccess: await checkTaskAccess() }),
  validateSearch: ({ taskId }): { taskId?: string } =>
    validTaskRunId(taskId) ? { taskId } : {},
  component: Tasks,
});
