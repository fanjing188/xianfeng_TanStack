import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { useSession } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { apiGet } from '@/lib/api-client';
import { formatDateTime } from '@/lib/time';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { UserCell } from '@/components/user-cell';

import { CopyButton } from './-copy-button';

type Task = {
  id: string;
  userId: string;
  email?: string;
  name?: string;
  providerTaskId: string | null;
  provider: string;
  model: string;
  mediaType: string;
  status: string;
  stale: boolean;
  costCredits: number;
  createdAt: string;
  updatedAt: string;
};
type Summary = {
  total: number;
  success: number;
  failed: number;
  running: number;
  stale: number;
  credits: number;
};
type List = Summary & {
  items: Task[];
  groups: (Summary & Pick<Task, 'provider' | 'model' | 'mediaType'>)[];
};
type Detail = Pick<Task, 'status' | 'updatedAt'> & {
  prompt?: string;
  moderation?: { input?: string; output?: string; failure?: string };
  charge?: { transactionNo: string; status: string; credits: number };
  result?: { texts: string[]; images: { url: string }[] };
};
const label = (key: string) => tDynamic('admin.tasks.' + key);
const statuses = [
  'pending',
  'processing',
  'success',
  'failed',
  'canceled',
  'stale',
];
const rate = (s: Summary) =>
  s.success + s.failed
    ? ((100 * s.success) / (s.success + s.failed)).toFixed(1) + '%'
    : '—';
function Status({ value }: { value: string }) {
  return (
    <span
      className={
        value === 'failed'
          ? 'text-destructive'
          : value === 'success'
            ? 'text-emerald-700 dark:text-emerald-400'
            : 'text-muted-foreground'
      }
    >
      {statuses.includes(value) ? label(value) : value}
    </span>
  );
}
function Preview({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return url && !failed ? (
    <img
      className="max-h-80 rounded-lg object-contain"
      src={url}
      referrerPolicy="no-referrer"
      alt={label('result')}
      onError={() => setFailed(true)}
    />
  ) : (
    <p>{label('unavailable')}</p>
  );
}
function TaskDetail({ task, viewer }: { task: Task; viewer: string }) {
  const query = useQuery({
    queryKey: ['admin-task', viewer, task.id],
    queryFn: () =>
      apiGet<Detail>('/api/admin/ai-tasks/' + encodeURIComponent(task.id)),
    gcTime: 0,
    retry: false,
  });
  const data = query.data;
  if (query.isError) return <p role="alert">{label('error')}</p>;
  if (!data) return <p>{label('loading')}</p>;
  const charge = data.charge;
  const settlement = !charge
    ? task.costCredits
      ? 'unknown'
      : 'free'
    : charge.credits !== -task.costCredits
      ? 'unknown'
      : charge.status === 'deleted'
        ? 'returned'
        : charge.status === 'active'
          ? data.status === 'failed'
            ? 'check'
            : 'charged'
          : 'unknown';
  return (
    <div className="space-y-5 pb-8 [overflow-wrap:anywhere]">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3">
        <dt>{label('id')}</dt>
        <dd>
          {task.id}
          <CopyButton value={task.id} />
        </dd>
        <dt>{label('external')}</dt>
        <dd>
          {task.providerTaskId || '—'}
          {task.providerTaskId && <CopyButton value={task.providerTaskId} />}
        </dd>
        <dt>{label('user')}</dt>
        <dd>{task.email || task.userId}</dd>
        <dt>{label('status')}</dt>
        <dd>
          <Status value={data.status} />
        </dd>
        <dt>{label('created')}</dt>
        <dd>{formatDateTime(task.createdAt)}</dd>
        <dt>{label('updated')}</dt>
        <dd>{formatDateTime(data.updatedAt)}</dd>
        <dt>{label('credits')}</dt>
        <dd>
          {task.costCredits} · {label(settlement)}
          {charge && (
            <div className="text-muted-foreground">
              {charge.transactionNo}
              <CopyButton value={charge.transactionNo} />
            </div>
          )}
        </dd>
        {(['input', 'output', 'failure'] as const).map((k) => {
          const value = data.moderation?.[k];
          return (
            <div className="contents" key={k}>
              <dt>{label(k)}</dt>
              <dd>{value ? label(value) : '—'}</dd>
            </div>
          );
        })}
      </dl>
      {data.prompt !== undefined && (
        <>
          <h3 className="border-t pt-4 font-semibold">{label('prompt')}</h3>
          <p className="whitespace-pre-wrap">{data.prompt || '—'}</p>
          <h3 className="border-t pt-4 font-semibold">{label('result')}</h3>
          {data.result?.texts.map((text, i) => (
            <p className="whitespace-pre-wrap" key={i}>
              {text}
            </p>
          ))}
          {data.result?.images.map(({ url }, i) => (
            <Preview key={url + i} url={url} />
          ))}
          {!data.result?.texts.length && !data.result?.images.length && (
            <p className="text-muted-foreground">{label('unavailable')}</p>
          )}
        </>
      )}
    </div>
  );
}
const empty = {
  status: '',
  provider: '',
  model: '',
  mediaType: '',
  from: '',
  until: '',
};
function Tasks() {
  const viewer = useSession().data?.user.id;
  const [task, select] = useState<Task>();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(empty);
  const [expanded, setExpanded] = useState(false);
  const [params, setParams] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => {
      const p = new URLSearchParams();
      for (const [key, value] of Object.entries({ ...filters, search })) {
        if (!value.trim()) continue;
        if (key === 'from' || key === 'until') {
          const date = new Date(value + 'T00:00:00');
          if (key === 'until') date.setDate(date.getDate() + 1);
          p.set(key, String(date.getTime()));
        } else p.set(key, value.trim());
      }
      setPage(1);
      setParams(p.toString());
    }, 300);
    return () => clearTimeout(timer);
  }, [filters, search]);
  const query = useQuery({
    queryKey: ['admin-tasks', viewer, params, page],
    queryFn: () =>
      apiGet<List>(
        '/api/admin/ai-tasks?page=' + page + '&pageSize=20&' + params
      ),
    enabled: !!viewer,
    placeholderData: (previous, prev) =>
      prev?.queryKey[1] === viewer ? keepPreviousData(previous) : undefined,
    retry: false,
  });
  const data = query.isError ? undefined : query.data;
  const columns: Column<Task>[] = [
    {
      header: label('id'),
      cell: (r) => (
        <button
          className="block max-w-44 cursor-pointer text-left hover:underline"
          onClick={() => select(r)}
        >
          <span className="block truncate font-mono">{r.id}</span>
          <span className="text-muted-foreground text-xs">
            {r.mediaType} · {label('detail')}
          </span>
        </button>
      ),
    },
    {
      header: label('status'),
      cell: (r) => (
        <>
          <Status value={r.status} />
          {r.stale && (
            <div className="text-xs text-amber-700 dark:text-amber-400">
              {label('stale')}
            </div>
          )}
        </>
      ),
    },
    {
      header: label('user'),
      cell: (r) =>
        r.email ? (
          <UserCell userId={r.userId} email={r.email} name={r.name} />
        ) : (
          r.userId
        ),
    },
    {
      header: label('model'),
      cell: (r) => (
        <>
          {r.model}
          <div className="text-muted-foreground text-xs">{r.provider}</div>
        </>
      ),
    },
    { header: label('credits'), cell: (r) => r.costCredits },
    { header: label('created'), cell: (r) => formatDateTime(r.createdAt) },
  ];
  return (
    <div className="min-w-0 space-y-5 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold">{label('title')}</h1>
        <p className="text-muted-foreground text-sm">{label('hint')}</p>
      </div>
      <div className="grid grid-cols-3 gap-2 xl:grid-cols-6">
        {(
          ['total', 'failed', 'stale', 'running', 'rate', 'credits'] as const
        ).map((key) => (
          <div key={key} className="rounded-xl border p-2 md:p-4">
            <div className="text-muted-foreground text-xs md:text-sm">
              {label(key)}
            </div>
            <div className="mt-1 text-lg font-semibold tabular-nums md:text-2xl">
              {data ? (key === 'rate' ? rate(data) : data[key]) : '—'}
            </div>
          </div>
        ))}
      </div>
      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer font-medium">
          {label('groups')}
        </summary>
        <div className="mt-3 max-h-64 overflow-auto">
          {data?.groups.map((g) => (
            <button
              key={JSON.stringify([g.provider, g.model, g.mediaType])}
              className="hover:bg-muted flex w-full cursor-pointer flex-wrap justify-between gap-2 border-t py-2 text-left text-sm"
              onClick={() => {
                setExpanded(true);
                setFilters({
                  ...filters,
                  provider: g.provider,
                  model: g.model,
                  mediaType: g.mediaType,
                });
              }}
            >
              <span>
                {g.provider} / {g.model} · {g.mediaType}
              </span>
              <span>
                {label('total')} {g.total} · {label('failed')} {g.failed} ·{' '}
                {label('rate')} {rate(g)} · {label('credits')} {g.credits}
              </span>
            </button>
          ))}
        </div>
      </details>
      <div className="min-w-0 space-y-4 rounded-xl border p-4">
        <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-3 xl:grid-cols-7">
          <label className="text-sm">
            {label('status')}
            <select
              className="bg-background mt-1 h-9 w-full rounded-md border px-2"
              value={filters.status}
              onChange={(e) =>
                setFilters({ ...filters, status: e.target.value })
              }
            >
              <option value="">{label('all')}</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
          </label>
          <Button
            variant="outline"
            className="md:hidden"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {label(expanded ? 'less' : 'more')}{' '}
            {Object.values(filters).filter(Boolean).length || ''}
          </Button>
          <div className={expanded ? 'contents' : 'hidden md:contents'}>
            {(['provider', 'model', 'mediaType', 'from', 'until'] as const).map(
              (key) => (
                <label key={key} className="min-w-0 text-sm">
                  {label(key)}
                  <Input
                    className="mt-1 min-w-0"
                    type={key === 'from' || key === 'until' ? 'date' : 'text'}
                    value={filters[key]}
                    onChange={(e) =>
                      setFilters({ ...filters, [key]: e.target.value })
                    }
                  />
                </label>
              )
            )}
            <Button
              variant="outline"
              onClick={() => {
                setFilters(empty);
                setSearch('');
                setPage(1);
              }}
            >
              {label('clear')}
            </Button>
          </div>
        </div>
        {query.isError && (
          <p role="alert" className="text-destructive">
            {label('error')}
          </p>
        )}
        <DataTable
          columns={columns}
          data={data?.items ?? []}
          total={data?.total ?? 0}
          page={page}
          pageSize={20}
          onPageChange={setPage}
          rowKey={(r) => r.id}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder={label('search')}
          onRefresh={() => query.refetch()}
          loading={query.isFetching || query.isPending}
          emptyText={label('empty')}
        />
      </div>
      <Sheet
        open={!!task}
        onOpenChange={(open) => {
          if (!open) select(undefined);
        }}
      >
        <SheetContent className="w-full overflow-y-auto px-5 sm:max-w-lg">
          <SheetHeader className="px-0">
            <SheetTitle>{label('detail')}</SheetTitle>
            <SheetDescription>
              {task?.provider} / {task?.model} · {task?.mediaType}
            </SheetDescription>
          </SheetHeader>
          {task && viewer && <TaskDetail task={task} viewer={viewer} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}
export const Route = createFileRoute('/admin/ai-tasks')({ component: Tasks });
