import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock3,
  Download,
  LoaderCircle,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { Link } from '@/core/i18n/navigation';
import { apiGet, apiPut } from '@/lib/api-client';
import { taskEntryLabel } from '@/lib/task-labels';
import { m } from '@/paraglide/messages.js';
import {
  announceTasks,
  historyPath,
  isActive,
  refreshTasks,
  taskApi,
  taskLabel,
  taskPhase,
  useOwnerTask,
  useTaskIdentity,
  type OwnerTask,
} from '@/hooks/use-owner-task';
import { TaskStep } from '@/components/task-step';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

function TaskIcon({ task }: { task: OwnerTask }) {
  if (task.receiptPending)
    return <Clock3 className="size-4 shrink-0 text-amber-600" />;
  if (isActive(task))
    return (
      <LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" />
    );
  return task.status === 'success' ? (
    <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
  ) : (
    <CircleAlert className="text-destructive size-4 shrink-0" />
  );
}

export function TaskProgress({ task }: { task: OwnerTask }) {
  return (
    <div className="grid gap-2 text-sm" role="status">
      <span className="flex items-center justify-center gap-2">
        <TaskIcon task={task} />
        {taskPhase(task)}
      </span>
      {isActive(task) && !task.receiptPending && (
        <progress
          className="h-1 w-full max-w-56 justify-self-center"
          aria-label={taskPhase(task)}
          max={100}
          value={task.progress}
        />
      )}
    </div>
  );
}

function useReadNotice() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiPut(taskApi + '?read=' + encodeURIComponent(id)),
    onSuccess: () => announceTasks(client),
    onError: () => toast.error(m['jobs.seenError']()),
  });
}

function taskFailure(task: OwnerTask) {
  if (task.failureMessage) return task.failureMessage;
  const failedAt = task.steps?.find((s) => s.outcome === 'failed')?.step;
  switch (task.failure) {
    case 'provider_submission_blocked':
      return m['jobs.issue.submission_blocked']();
    case 'provider_generation_blocked':
      return m['jobs.issue.generation_blocked']();
    case 'provider_rejected':
      return m['jobs.issue.rejected']();
    case 'output_blocked':
      return m['jobs.issue.output_blocked']();
    case 'moderation_unavailable':
      return m['jobs.issue.review_unavailable']();
    case 'result_unavailable':
      if (failedAt === 'storage') return m['jobs.issue.storage_failed']();
      if (failedAt === 'generation') return m['jobs.issue.invalid_result']();
      return m['jobs.issue.result_unavailable']();
    case 'generation_failed':
      if (failedAt === 'submission') return m['jobs.issue.submission_failed']();
      return m['jobs.issue.generation_failed']();
  }
}

function OwnerTimeline({ task }: { task: OwnerTask }) {
  if (!task.steps?.length) return null;
  const titles = {
    acceptance: m['jobs.milestone.acceptance'](),
    submission: m['jobs.milestone.submission'](),
    generation: m['jobs.milestone.generation'](),
    output_review: m['jobs.milestone.review'](),
    storage: m['jobs.milestone.storage'](),
    delivery: m['jobs.milestone.delivery'](),
    task: m['jobs.milestone.task'](),
  };
  return (
    <section className="min-w-0 border-t pt-4">
      <h3 className="mb-3 text-sm font-semibold">{m['jobs.timeline']()}</h3>
      <ol aria-label={m['jobs.timeline']()}>
        {task.steps.map(({ step, outcome, createdAt }) => (
          <TaskStep
            key={step}
            title={titles[step]}
            outcome={outcome}
            time={
              <time dateTime={createdAt}>
                {new Date(createdAt).toLocaleString()}
              </time>
            }
          />
        ))}
      </ol>
    </section>
  );
}

export function TaskDetail({ id, close }: { id: string; close: () => void }) {
  const userId = useTaskIdentity();
  const query = useOwnerTask(userId, { taskId: id, status: 'processing' });
  const task = query.data;
  const image = task?.result?.images[0];
  const issue = task && taskFailure(task);
  const { mutate } = useReadNotice();
  const read = useRef('');
  const { data: activity } = useQuery<{ items: OwnerTask[] }>({
    queryKey: ['task-activity', userId],
    enabled: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (
      task &&
      !isActive(task) &&
      read.current !== id &&
      activity?.items?.some((item) => item.taskId === id)
    ) {
      read.current = id;
      mutate(id);
    }
  }, [id, task, mutate, activity]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        closeLabel={m['jobs.close']()}
      >
        <DialogHeader>
          <DialogTitle>
            {task ? taskLabel(task) : m['jobs.details']()}
          </DialogTitle>
          <DialogDescription>
            {task?.entry && (
              <span className="mb-1 block wrap-anywhere">
                {taskEntryLabel(task.entry)}
                {task.entry.page && ' · ' + task.entry.page}
              </span>
            )}
            {task?.createdAt
              ? new Date(task.createdAt).toLocaleString()
              : m['jobs.details']()}
          </DialogDescription>
        </DialogHeader>
        {query.isError ? (
          <div role="alert">
            {m['jobs.error']()}{' '}
            <Button variant="outline" onClick={() => void query.refetch()}>
              {m['jobs.retry']()}
            </Button>
          </div>
        ) : !task ? (
          <p>{m['jobs.loading']()}</p>
        ) : (
          <>
            {image && (
              <img
                src={image.url}
                alt={m['jobs.preview']()}
                className="bg-muted max-h-[48dvh] w-full rounded-lg object-contain"
              />
            )}
            <TaskProgress task={task} />
            {task.receiptPending ? (
              <p>{m['receiptPending']()}</p>
            ) : issue ? (
              <p className="text-sm leading-relaxed">{issue}</p>
            ) : task.status === 'success' &&
              !image &&
              !task.result?.texts?.length ? (
              <p>{m['jobs.unavailable']()}</p>
            ) : null}
            {task.result?.texts?.map((text, i) => (
              <p
                key={i}
                className="bg-muted max-h-32 overflow-auto rounded-lg p-3 wrap-anywhere whitespace-pre-wrap"
              >
                {text}
              </p>
            ))}
            <div className="flex flex-wrap justify-end gap-2 empty:hidden">
              {task.receiptPending && (
                <Button
                  disabled={query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  {m['jobs.check_status']()}
                </Button>
              )}
              {image && (
                <a
                  href={image.url}
                  download
                  rel="noreferrer"
                  className={buttonVariants()}
                >
                  <Download />
                  {m['jobs.download']()}
                </a>
              )}
            </div>
            <OwnerTimeline task={task} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TaskNotifications() {
  const userId = useTaskIdentity();
  return userId ? <TaskInbox key={userId} userId={userId} /> : null;
}

function TaskInbox({ userId }: { userId: string }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState('');
  const [notice, setNotice] = useState<OwnerTask[]>([]);
  const [visible, setVisible] = useState(
    () => typeof document !== 'undefined' && !document.hidden
  );
  useEffect(() => {
    const visibility = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);
  const shown = useRef(new Set<string>());
  const panel = useRef<HTMLDivElement>(null);
  const read = useReadNotice();
  const { data } = useQuery({
    queryKey: ['task-activity', userId],
    queryFn: ({ signal }) =>
      apiGet<{ items: OwnerTask[] }>(taskApi + '?active=1', { signal }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: (q) =>
      q.state.error
        ? 15000
        : q.state.data?.items?.some(isActive)
          ? 5000
          : false,
  });
  const items = data?.items ?? [];
  const running = items.filter((t) => isActive(t) && !t.receiptPending).length;
  const fresh = notice.filter((t) =>
    items.some((item) => item.taskId === t.taskId)
  );
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === 'tasks:refresh') refreshTasks(client);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [client]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  useEffect(() => {
    if (!visible) return;
    const next = data?.items?.filter(
      (t) => !isActive(t) && !shown.current.has(t.taskId)
    );
    if (!next?.length) return;
    for (const task of next) {
      shown.current.add(task.taskId);
    }
    // A hidden tab must not consume the reminder. Only the visible tab
    // claims the toast. The server retains unread items until explicitly seen.
    const claimed = next.filter((task) => {
      try {
        const key = 'task-activity:notices';
        const seen: string[] = JSON.parse(localStorage.getItem(key) ?? '[]');
        if (seen.includes(task.taskId)) return false;
        localStorage.setItem(
          key,
          JSON.stringify([task.taskId, ...seen.slice(0, 99)])
        );
      } catch {
        /* In-memory deduplication still applies. */
      }
      return true;
    });
    if (claimed.length) setNotice((prev) => [...claimed, ...prev]);
    for (const queryKey of [['task-history'], ['credits-balance'], ['visitor']])
      void client.invalidateQueries({ queryKey });
  }, [client, data, visible]);
  useEffect(() => {
    if (!notice.length) return;
    const timer = setTimeout(() => setNotice([]), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  function show(task: OwnerTask) {
    setOpen(false);
    setNotice([]);
    setId(task.taskId);
  }
  const latest = fresh[0];
  const title =
    running === 1
      ? m['jobs.single']()
      : running
        ? m['jobs.running']({ count: running })
        : items.length === 1 && items[0].receiptPending
          ? m['jobs.pending']()
          : m['jobs.updates']({ count: items.length });
  return (
    <>
      {id && <TaskDetail key={id} id={id} close={() => setId('')} />}
      {!!items.length && !id && (
        <div
          ref={panel}
          className="pointer-events-none fixed top-[max(5rem,env(safe-area-inset-top))] right-3 z-40 flex max-w-[calc(100vw-1.5rem)] flex-col items-end gap-2 text-sm md:right-6"
          data-testid="task-inbox"
        >
          <button
            type="button"
            aria-expanded={open}
            onClick={() => {
              setNotice([]);
              setOpen(!open);
            }}
            className="bg-popover text-popover-foreground pointer-events-auto flex cursor-pointer items-center gap-2 rounded-full border px-3 py-2 font-medium shadow-md"
          >
            <TaskIcon
              task={
                items.find((t) => isActive(t) && !t.receiptPending) ?? items[0]
              }
            />
            <span className="max-sm:sr-only">{title}</span>
            <span className="sm:hidden" aria-hidden="true">
              {running || items.length}
            </span>
            {running > 0 && items.length > running && (
              <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-xs">
                +{items.length - running}
              </span>
            )}
            <ChevronDown className="hidden size-4 sm:block" />
          </button>
          {open ? (
            <div className="bg-popover text-popover-foreground motion-safe:animate-in motion-safe:fade-in pointer-events-auto w-80 max-w-full rounded-2xl border p-2 shadow-xl">
              <div className="flex items-center justify-between px-2 py-1 font-semibold">
                {m['jobs.history']()}
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={m['jobs.close']()}
                  onClick={() => setOpen(false)}
                >
                  <X />
                </Button>
              </div>
              <div className="max-h-[min(50dvh,24rem)] overflow-y-auto">
                {items.map((t) => (
                  <div
                    key={t.taskId}
                    className="hover:bg-muted flex items-center rounded-xl"
                  >
                    <button
                      type="button"
                      onClick={() => show(t)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 p-3 text-left"
                    >
                      <TaskIcon task={t} />
                      <span className="grid min-w-0">
                        <span className="truncate font-medium">
                          {taskLabel(t)}
                        </span>
                        {t.entry && (
                          <span className="text-muted-foreground truncate text-xs">
                            {taskEntryLabel(t.entry)}
                          </span>
                        )}
                        <span className="text-muted-foreground text-xs">
                          {taskPhase(t)}{' '}
                          {t.createdAt &&
                            ' · ' + new Date(t.createdAt).toLocaleTimeString()}
                        </span>
                      </span>
                    </button>
                    {!isActive(t) && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={read.isPending}
                        aria-label={m['jobs.hide']()}
                        onClick={() => read.mutate(t.taskId)}
                      >
                        <X />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <Link
                href={historyPath}
                className="flex items-center justify-center gap-1 border-t pt-3 pb-1 font-medium"
                onClick={() => setOpen(false)}
              >
                {m['jobs.all']()}
                <ArrowUpRight className="size-4" />
              </Link>
            </div>
          ) : (
            latest && (
              <div
                role="status"
                className="bg-popover text-popover-foreground motion-safe:animate-in motion-safe:slide-in-from-right-2 pointer-events-auto w-72 max-w-full rounded-2xl border p-4 shadow-xl"
              >
                <div className="flex items-center gap-2 font-medium">
                  <TaskIcon task={latest} />
                  {fresh.length > 1
                    ? m['jobs.summary']({ count: fresh.length })
                    : taskPhase(latest)}
                  <Button
                    className="ml-auto"
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => setNotice([])}
                    aria-label={m['jobs.close']()}
                  >
                    <X />
                  </Button>
                </div>
                <div className="mt-3 flex gap-2">
                  <Button
                    size="sm"
                    onClick={() =>
                      fresh.length > 1 ? setOpen(true) : show(latest)
                    }
                  >
                    {fresh.length === 1 && latest.status === 'success'
                      ? m['jobs.result']()
                      : m['jobs.view']()}
                  </Button>
                </div>
              </div>
            )
          )}
        </div>
      )}
    </>
  );
}
