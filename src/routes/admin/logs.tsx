import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { RefreshCw } from 'lucide-react';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { useCurrentLocale } from '@/core/i18n/navigation';
import { ApiError, apiGet, type PageResult } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import { LogFilterForm, type LogFilters } from './-logs-filters';
import {
  categories,
  categoryName,
  LogDetails,
  LogRecords,
  type LogCategory,
  type LogItem,
} from './-logs-records';

const pageSize = 20;
const categorySchema = z.enum(categories);

export const Route = createFileRoute('/admin/logs')({
  validateSearch: (
    search: Record<string, unknown>
  ): { category?: LogCategory } => ({
    category: categorySchema.safeParse(search.category).data,
  }),
  component: LogsPage,
});

interface LogsReport extends PageResult<LogItem> {
  stats: { today: number; warning: number; error: number; audit: number };
  canAudit: boolean;
}

function LogsPage() {
  const session = useSession();
  const viewer = session.data?.user.id;
  const checkingSession = session.isPending || session.isRefetching;

  if (viewer && !session.error) {
    return (
      <ViewerLogs
        key={viewer}
        viewer={viewer}
        checkingSession={checkingSession}
      />
    );
  }

  return (
    <div className="min-w-0 space-y-5">
      <h1 className="text-xl font-semibold tracking-tight">
        {m['admin.logs.title']()}
      </h1>
      {checkingSession ? (
        <p role="status" className="text-muted-foreground text-sm">
          {m['common.table.loading']()}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-destructive text-sm">
            {session.error
              ? m['admin.logs.load_error']()
              : m['admin.logs.denied']()}
          </p>
          {session.error && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void session.refetch()}
            >
              {m['common.table.refresh']()}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function ViewerLogs({
  viewer,
  checkingSession,
}: {
  viewer: string;
  checkingSession: boolean;
}) {
  const { category } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [filters, setFilters] = useState<LogFilters>({});
  const [pagination, setPagination] = useState({ category, page: 1 });
  const [selectedId, setSelectedId] = useState<string>();
  const returnFocus = useRef<HTMLButtonElement>(null);
  const locale = useCurrentLocale();
  const number = new Intl.NumberFormat(locale);
  const page = category === pagination.category ? pagination.page : 1;
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (category) params.set('category', category);
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const query = useQuery({
    queryKey: ['admin-logs', viewer, params.toString()],
    queryFn: ({ signal }) =>
      apiGet<LogsReport>(`/api/admin/logs?${params}`, {
        signal,
        cache: 'no-store',
      }),
    enabled: !checkingSession,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  // Authorize the current result before rendering rows, stats, or a detail.
  const checkingAccess =
    checkingSession || query.isPending || query.fetchStatus !== 'idle';
  const data = !checkingAccess && query.isSuccess ? query.data : undefined;
  const status =
    query.error instanceof ApiError ? query.error.httpStatus : undefined;
  const denied = status === 401 || status === 403;
  const deniedAudit =
    category === 'audit' && ((!!data && !data.canAudit) || status === 403);
  const items =
    data?.items.filter((item) => data.canAudit || item.category !== 'audit') ??
    [];
  const item = items.find((entry) => entry.id === selectedId);
  useEffect(() => {
    if (!item) setSelectedId(undefined);
  }, [item]);
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const stats = [
    [m['admin.logs.today'](), data?.stats.today, ''],
    [
      m['admin.logs.warnings_today'](),
      data?.stats.warning,
      'text-amber-700 dark:text-amber-300',
    ],
    [m['admin.logs.errors_today'](), data?.stats.error, 'text-destructive'],
    ...(data?.canAudit
      ? [[m['admin.logs.audit_today'](), data.stats.audit, ''] as const]
      : []),
  ] as const;

  function goToPage(next: number) {
    setSelectedId(undefined);
    setPagination({ category, page: next });
  }

  function chooseCategory(next?: LogCategory) {
    if (next === category) return;
    setSelectedId(undefined);
    setPagination({ category: next, page: 1 });
    void navigate({ search: { category: next }, resetScroll: false });
  }

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">
          {m['admin.logs.title']()}
        </h1>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={checkingAccess}
          onClick={() => void query.refetch()}
        >
          <RefreshCw aria-hidden="true" />
          {m['common.table.refresh']()}
        </Button>
      </div>

      <section aria-labelledby="log-stats-title" className="space-y-2">
        <h2
          id="log-stats-title"
          className="text-muted-foreground text-xs font-medium"
        >
          {m['admin.logs.stats_heading']()}
        </h2>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stats.map(([label, value, tone]) => (
            <div
              key={label}
              className="bg-card min-w-0 rounded-xl border p-3 sm:p-4"
            >
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd
                className={`mt-1 text-2xl font-semibold tabular-nums ${tone}`}
              >
                {value === undefined ? '—' : number.format(value)}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section
        aria-label={m['admin.logs.title']()}
        className="bg-card min-w-0 rounded-xl border"
      >
        <div className="space-y-4 p-4">
          <div
            role="group"
            aria-label={m['admin.logs.category']()}
            className="flex flex-wrap gap-2"
          >
            <Button
              type="button"
              variant={!category ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={!category}
              onClick={() => chooseCategory()}
            >
              {m['admin.logs.all_categories']()}
            </Button>
            {categories
              .filter((key) => key !== 'audit' || data?.canAudit)
              .map((key) => (
                <Button
                  key={key}
                  type="button"
                  variant={category === key ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={category === key}
                  onClick={() => chooseCategory(key)}
                >
                  {categoryName[key]()}
                </Button>
              ))}
          </div>
          <LogFilterForm
            onApply={(next) => {
              setFilters(next);
              goToPage(1);
            }}
          />
        </div>

        {checkingAccess ? (
          <p
            role="status"
            className="text-muted-foreground border-t p-4 text-sm"
          >
            {m['common.table.loading']()}
          </p>
        ) : query.isError || deniedAudit ? (
          <p role="alert" className="text-destructive border-t p-4 text-sm">
            {deniedAudit
              ? m['admin.logs.audit_denied']()
              : denied
                ? m['admin.logs.denied']()
                : m['admin.logs.load_error']()}
          </p>
        ) : items.length ? (
          <LogRecords
            items={items}
            onSelect={(id, trigger) => {
              returnFocus.current = trigger;
              setSelectedId(id);
            }}
          />
        ) : (
          <p className="text-muted-foreground border-t p-4 text-sm">
            {m['admin.logs.empty']()}
          </p>
        )}

        {!deniedAudit && data && (
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-muted-foreground text-sm">
              {m['common.table.total']({ count: number.format(total) })}
            </p>
            {(pages > 1 || page > 1) && (
              <nav
                aria-label={m['admin.logs.pagination']()}
                className="flex flex-wrap items-center gap-2"
              >
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => goToPage(Math.min(page - 1, pages))}
                >
                  {m['common.table.previous']()}
                </Button>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {m['common.table.page_info']({ current: page, total: pages })}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= pages}
                  onClick={() => goToPage(page + 1)}
                >
                  {m['common.table.next']()}
                </Button>
              </nav>
            )}
          </div>
        )}
      </section>

      <LogDetails
        item={item}
        close={() => setSelectedId(undefined)}
        returnFocus={returnFocus}
      />
    </div>
  );
}
