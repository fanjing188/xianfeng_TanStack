import { useQuery, type QueryClient } from '@tanstack/react-query';

import { useSession } from '@/core/auth/client';
import { apiGet } from '@/lib/api-client';
import type { PublicTaskEntry } from '@/lib/task-entry';
import { taskTitle } from '@/lib/task-labels';
import type { OwnerTaskStep } from '@/lib/task-timeline';
import { m } from '@/paraglide/messages.js';
import { useVisitor } from '@/hooks/use-visitor';

export type OwnerTask = {
  taskId: string;
  status: 'pending' | 'processing' | 'success' | 'failed' | 'canceled';
  phase?: string;
  progress?: number;
  receiptPending?: boolean;
  typeKey?: string;
  mediaType?: string;
  entry?: PublicTaskEntry;
  createdAt?: string;
  finishedAt?: string;
  result?: { texts?: string[]; images: { url: string; mimeType?: string }[] };
  steps?: OwnerTaskStep[];
  failure?: string;
  failureMessage?: string;
};

export function isActive(task?: OwnerTask) {
  return task?.status === 'processing' || task?.status === 'pending';
}
export function useTaskIdentity() {
  const { data: session, isPending } = useSession();
  const visitor = useVisitor(!session?.user && !isPending);
  return session?.user?.id ?? (visitor.data?.active ? 'guest' : undefined);
}
export function taskLabel(task: OwnerTask) {
  return taskTitle(task.taskId, task.typeKey, task.mediaType);
}
export function taskPhase(task: OwnerTask) {
  if (task.receiptPending) return m['jobs.pending']();
  switch (task.status) {
    case 'success':
      return m['jobs.ready']();
    case 'failed':
      return m['jobs.failed']();
    case 'canceled':
      return m['jobs.canceled']();
  }
  switch (task.phase) {
    case 'submitting':
      return m['jobs.submitting']();
    case 'review':
      return m['jobs.review']();
    case 'saving':
      return m['jobs.saving']();
    default:
      return m['jobs.generating']();
  }
}
export function refreshTasks(client: QueryClient) {
  for (const key of [
    'task-activity',
    'task-history',
    'credits-balance',
    'visitor',
  ]) {
    void client.invalidateQueries({ queryKey: [key] });
  }
}

export function announceTasks(client: QueryClient) {
  refreshTasks(client);
  // No account data in cross-tab messages. Each tab reads its own session.
  try {
    localStorage.setItem('tasks:refresh', crypto.randomUUID());
  } catch {
    /* Storage may be disabled. */
  }
}

export function useOwnerTask(
  userId?: string,
  task?: OwnerTask,
  delayed = false
) {
  return useQuery({
    queryKey: ['owner-task', userId, task?.taskId],
    queryFn: ({ signal }) =>
      apiGet<OwnerTask>(
        taskApi + '?taskId=' + encodeURIComponent(task!.taskId),
        { signal }
      ),
    enabled: !!userId && isActive(task),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 1800,
    gcTime: 0,
    refetchInterval: (q) => {
      const current = q.state.data ?? task;
      return !current?.receiptPending && isActive(current)
        ? delayed
          ? 10000
          : q.state.error
            ? 5000
            : 2400
        : false;
    },
  });
}

export const taskApi = '/api/ai/tasks';
export const historyPath = '/settings/tasks';
