import { tDynamic } from '@/core/i18n/dynamic';
import { localizeBilingualText } from '@/lib/activity-admin';
import type { TaskEntry } from '@/lib/task-entry';
import { formatDateTime } from '@/lib/time';
import { getLocale as getUiLocale } from '@/paraglide/runtime.js';

export { taskTypeLabel } from '@/lib/task-labels';

export const taskLabel = (key: string) => tDynamic('admin.tasks.' + key);

export const campaignLabel = (name: string) =>
  localizeBilingualText(name, getUiLocale());

export function taskCodeLabel(code: string | null | undefined) {
  if (!code) return '—';
  const label = taskLabel(code);
  return label === 'admin.tasks.' + code ? code : label;
}

export function taskDate(date: string | null | undefined) {
  return date ? formatDateTime(date) : '—';
}

export const taskStatuses = [
  'accepted',
  'pending',
  'processing',
  'waiting',
  'success',
  'failed',
  'canceled',
] as const;

export type TaskStatus = (typeof taskStatuses)[number];

export type TaskRow = {
  id: string;
  requestId?: string | null;
  userId: string | null;
  email?: string | null;
  userType?: string | null;
  guestEmail?: string | null;
  name?: string | null;
  typeKey: string;
  category: string;
  source: string | null;
  entry?: TaskEntry;
  providerTaskId: string | null;
  provider: string | null;
  model: string | null;
  mediaType: string | null;
  status: TaskStatus;
  stage: string | null;
  progress: number | null;
  errorCode?: string | null;
  anomaly: string | null;
  stale?: boolean;
  anomalous?: boolean;
  costCredits?: number | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

export type TaskRejection = {
  id: string;
  userId: string | null;
  email?: string | null;
  userType?: string | null;
  guestEmail?: string | null;
  name?: string | null;
  typeKey: string;
  stage: string;
  reason: string;
  durationMs: number | null;
  occurrences: number;
  createdAt: string;
};

const STATUS_STYLES: Record<TaskStatus, string> = {
  accepted: 'bg-muted text-muted-foreground',
  pending: 'bg-muted text-muted-foreground',
  processing: 'bg-blue-500/12 text-blue-800 dark:text-blue-300',
  waiting: 'bg-blue-500/12 text-blue-800 dark:text-blue-300',
  success: 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300',
  failed: 'bg-destructive/10 text-destructive dark:text-red-300',
  canceled: 'bg-muted text-muted-foreground',
};

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span
      className={
        'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ' +
        STATUS_STYLES[status]
      }
    >
      {taskCodeLabel(status)}
    </span>
  );
}

export function TaskStage({
  stage,
  progress,
}: Pick<TaskRow, 'stage' | 'progress'>) {
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs">
      {stage && (
        <span className="[overflow-wrap:anywhere]">{taskCodeLabel(stage)}</span>
      )}
      {progress != null && <span className="tabular-nums">{progress}%</span>}
    </span>
  );
}

export function taskDuration(task: TaskRow) {
  const end = task.finishedAt
    ? Date.parse(task.finishedAt)
    : ['success', 'failed', 'canceled'].includes(task.status)
      ? NaN
      : Date.now();
  const ms = end - Date.parse(task.createdAt);
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return ms + ' ms';
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' s';
  return Math.floor(ms / 60000) + ' min ' + Math.floor((ms / 1000) % 60) + ' s';
}
