import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, useLocation } from '@tanstack/react-router';

import { useRouter } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { taskEntryLabel } from '@/lib/task-labels';
import { m } from '@/paraglide/messages.js';
import {
  historyPath,
  isActive,
  taskApi,
  taskLabel,
  useTaskIdentity,
  type OwnerTask,
} from '@/hooks/use-owner-task';
import { TaskDetail, TaskProgress } from '@/components/task-notifications';
import { Button } from '@/components/ui/button';

export const Route = createFileRoute('/settings/tasks')({ component: Tasks });
function Tasks() {
  const user = useTaskIdentity();
  const id = useLocation({
    select: (l) => new URLSearchParams(l.searchStr).get('taskId'),
  });
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('all');
  const query = useQuery({
    queryKey: ['task-history', user, filter, page],
    enabled: !!user,
    gcTime: 0,
    queryFn: ({ signal }) =>
      apiGet<{ items: OwnerTask[]; hasMore: boolean }>(
        taskApi + '?filter=' + filter + '&page=' + page,
        { signal }
      ),
    refetchInterval: (q) => (q.state.data?.items.some(isActive) ? 5000 : false),
  });
  return (
    <section className="mx-auto grid w-full max-w-4xl gap-5 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-semibold">{m['jobs.history']()}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {m['jobs.intro']()}
        </p>
      </header>
      <div className="flex flex-wrap gap-2">
        {[
          ['all', m['jobs.all']()],
          ['active', m['jobs.active']()],
          ['success', m['jobs.success_filter']()],
          ['failed', m['jobs.failed_filter']()],
          ['canceled', m['jobs.canceled_filter']()],
        ].map(([key, label]) => (
          <Button
            key={key}
            variant={key === filter ? 'default' : 'outline'}
            size="sm"
            aria-pressed={filter === key}
            onClick={() => {
              setPage(1);
              setFilter(key);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      {query.isPending && <p role="status">{m['jobs.loading']()}</p>}
      {query.isError && (
        <Button variant="outline" onClick={() => void query.refetch()}>
          {m['jobs.retry']()}
        </Button>
      )}
      {query.data?.items.length === 0 && <p>{m['jobs.empty']()}</p>}
      {query.data?.items.map((t) => (
        <button
          data-testid="owner-task-row"
          className="hover:bg-muted flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-left"
          key={t.taskId}
          onClick={() =>
            router.push(historyPath + '?taskId=' + encodeURIComponent(t.taskId))
          }
        >
          <span className="grid min-w-0 gap-1 wrap-anywhere">
            <strong>{taskLabel(t)}</strong>
            {t.entry && (
              <span className="text-sm">{taskEntryLabel(t.entry)}</span>
            )}
            <span className="text-muted-foreground text-xs">
              {t.createdAt && new Date(t.createdAt).toLocaleString()}
            </span>
          </span>
          <TaskProgress task={t} />
          <span className="text-sm underline">{m['jobs.view']()}</span>
        </button>
      ))}
      {(page > 1 || query.data?.hasMore) && (
        <div className="flex justify-center gap-3">
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
            {m['jobs.previous']()}
          </Button>
          <Button
            disabled={!query.data?.hasMore}
            onClick={() => setPage(page + 1)}
          >
            {m['jobs.next']()}
          </Button>
        </div>
      )}
      {id && (
        <TaskDetail
          key={id}
          id={id}
          close={() => router.replace(historyPath)}
        />
      )}
    </section>
  );
}
