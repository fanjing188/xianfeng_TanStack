import { useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronRight, Copy } from 'lucide-react';
import { toast } from 'sonner';

import { getTaskType } from '@/config/tasks';
import { apiGet, type PageResult } from '@/lib/api-client';
import { safeTaskFields } from '@/lib/task-fields';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { GuestBadge, UserCell } from '@/components/user-cell';

import { CopyButton } from './-copy-button';
import {
  taskCodeLabel,
  taskDate,
  taskDuration,
  taskLabel,
  TaskStatusBadge,
  taskTypeLabel,
  type TaskRow,
  type TaskStatus,
} from './-task-shared';

type TaskDetail = TaskRow & {
  businessId: string | null;
  source: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  deadlineAt: string | null;
  parameters?: Record<string, unknown>;
  moderation?: { input?: string; output?: string; failure?: string };
  charge?: { transactionNo: string; status: string; credits: number };
  creditAudit?: 'free' | 'charged' | 'returned' | 'review';
  netCredits?: number | null;
  prompt?: string;
  result?: { texts: string[]; images: { url: string; mimeType: string }[] };
  legacy?: boolean;
};

type TaskEvent = {
  id: string;
  kind: string;
  stage: string;
  status: TaskStatus;
  detail: Record<string, unknown> | null;
  createdAt: string;
};

type EventGroup = { latest: TaskEvent; firstAt: string; count: number };

function groupTimeline(events: TaskEvent[]) {
  const groups: EventGroup[] = [];
  for (const event of events) {
    const prior = groups.at(-1);
    if (
      prior &&
      (event.kind === 'poll' || event.kind.startsWith('poll_')) &&
      event.kind === prior.latest.kind &&
      event.stage === prior.latest.stage &&
      event.status === prior.latest.status
    ) {
      prior.firstAt = event.createdAt;
      prior.count += 1;
    } else {
      groups.push({ latest: event, firstAt: event.createdAt, count: 1 });
    }
  }
  return groups;
}

function DetailSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-3 rounded-xl border p-4">
      <h3 className="font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Field({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{title}</dt>
      <dd className="mt-0.5 [overflow-wrap:anywhere]">{children ?? '—'}</dd>
    </div>
  );
}

function IdField({ title, value }: { title: string; value?: string | null }) {
  return (
    <Field title={title}>
      {value ? (
        <span className="flex items-center gap-1">
          <code className="min-w-0 text-xs">{value}</code>
          <CopyButton value={value} />
        </span>
      ) : (
        '—'
      )}
    </Field>
  );
}

function TaskTimeline({
  id,
  viewer,
  refreshMs,
}: {
  id: string;
  viewer: string;
  refreshMs: number | false;
}) {
  const query = useInfiniteQuery({
    queryKey: ['admin-task-logs', viewer, id],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      apiGet<PageResult<TaskEvent> & { legacy?: boolean }>(
        '/api/admin/tasks/' +
          encodeURIComponent(id) +
          '/logs?page=' +
          pageParam +
          '&pageSize=20',
        { signal }
      ),
    getNextPageParam: (last, _pages, page) =>
      page * 20 < last.total ? page + 1 : undefined,
    refetchInterval: refreshMs,
    refetchOnWindowFocus: false,
    gcTime: 0,
    retry: false,
  });
  const events = Array.from(
    new Map(
      query.data?.pages.flatMap((page) =>
        page.items.map((event) => [event.id, event] as const)
      )
    ).values()
  );
  const groups = groupTimeline(events);
  const legacy = query.data?.pages[0]?.legacy;

  return (
    <DetailSection title={m['admin.tasks.timeline']()}>
      {query.isPending && <p role="status">{m['admin.tasks.loading']()}</p>}
      {query.isError && (
        <div className="space-y-2">
          <p role="alert" className="text-destructive">
            {m['admin.tasks.logs_error']()}
          </p>
          <Button size="sm" variant="outline" onClick={() => query.refetch()}>
            {m['admin.tasks.refresh']()}
          </Button>
        </div>
      )}
      {query.isSuccess && !events.length && (
        <p className="text-muted-foreground">
          {legacy
            ? m['admin.tasks.timeline_legacy']()
            : m['admin.tasks.no_logs']()}
        </p>
      )}
      <ol className="ml-1.5 space-y-4 border-s pl-4 empty:hidden">
        {groups.map(({ latest: event, firstAt, count }) => {
          const detail = safeTaskFields(event.detail);
          return (
            <li
              key={event.id}
              className="before:bg-muted-foreground relative [overflow-wrap:anywhere] before:absolute before:top-2 before:-left-[21px] before:size-2 before:rounded-full"
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium">
                  {['created', 'charged', 'progress'].includes(event.kind)
                    ? taskLabel('event_' + event.kind)
                    : taskCodeLabel(event.kind)}
                </p>
                {['success', 'failed', 'canceled'].includes(event.status) && (
                  <TaskStatusBadge status={event.status} />
                )}
              </div>
              <p className="text-muted-foreground mt-1 text-xs">
                {taskCodeLabel(event.stage)} ·{' '}
                {count > 1
                  ? m['admin.tasks.occurrences']() + ' ' + count
                  : taskDate(event.createdAt)}
              </p>
              {count > 1 && (
                <p className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-xs">
                  <span>
                    {m['admin.tasks.first_event']()} {taskDate(firstAt)}
                  </span>
                  <span>
                    {m['admin.tasks.last_event']()} {taskDate(event.createdAt)}
                  </span>
                </p>
              )}
              <details
                className="group mt-2"
                open={
                  event.kind === 'failed' || event.kind === 'submission_unknown'
                }
              >
                <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-xs font-medium hover:underline [&::-webkit-details-marker]:hidden">
                  <ChevronRight
                    aria-hidden="true"
                    className="size-3.5 group-open:rotate-90"
                  />
                  {count > 1
                    ? m['admin.tasks.latest_fields']()
                    : m['admin.tasks.technical_fields']()}
                </summary>
                <dl className="bg-muted mt-2 space-y-2 rounded-md p-3">
                  <Field title={m['admin.tasks.status_at_event']()}>
                    {taskCodeLabel(event.status)}
                  </Field>
                  {Object.entries(detail).map(([key, value]) => (
                    <Field
                      key={key}
                      title={taskCodeLabel(
                        key === 'reason' ? 'failure_reason' : key
                      )}
                    >
                      <code>
                        {typeof value === 'string' &&
                        ['reason', 'source', 'review', 'errorCode'].includes(
                          key
                        )
                          ? taskCodeLabel(value)
                          : String(value)}
                      </code>
                    </Field>
                  ))}
                </dl>
              </details>
            </li>
          );
        })}
      </ol>
      {query.hasNextPage && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => query.fetchNextPage()}
          disabled={query.isFetching}
        >
          {m['admin.tasks.load_more_logs']()}
        </Button>
      )}
    </DetailSection>
  );
}

function ResultImage({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return url && !failed ? (
    <img
      className="max-h-80 rounded-lg object-contain"
      src={url}
      referrerPolicy="no-referrer"
      alt={m['admin.tasks.result']()}
      onError={() => setFailed(true)}
    />
  ) : (
    <p className="text-muted-foreground">{m['admin.tasks.unavailable']()}</p>
  );
}

function AiDetails({ data }: { data: TaskDetail }) {
  return (
    <>
      {data.moderation && (
        <DetailSection title={m['admin.tasks.audit']()}>
          <dl className="grid grid-cols-2 gap-3">
            {(['input', 'output', 'failure'] as const).map((key) => (
              <Field title={taskLabel(key)} key={key}>
                {taskCodeLabel(data.moderation?.[key])}
              </Field>
            ))}
          </dl>
        </DetailSection>
      )}
      {data.creditAudit !== undefined && data.creditAudit !== 'free' && (
        <DetailSection title={m['admin.tasks.credits']()}>
          <dl className="grid grid-cols-2 gap-3">
            <Field title={m['admin.tasks.credits_listed']()}>
              {data.costCredits}
            </Field>
            <Field title={m['admin.tasks.credits_net']()}>
              {data.netCredits}
            </Field>
            <Field title={m['admin.tasks.credit_audit']()}>
              {taskCodeLabel(
                data.creditAudit === 'review' ? 'unknown' : data.creditAudit
              )}
            </Field>
            <IdField
              title={m['admin.tasks.transaction']()}
              value={data.charge?.transactionNo}
            />
          </dl>
        </DetailSection>
      )}
      {data.prompt !== undefined && (
        <DetailSection title={m['admin.tasks.prompt']()}>
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">
            {data.prompt || '—'}
          </p>
        </DetailSection>
      )}
      {(data.prompt !== undefined || data.result) && (
        <DetailSection title={m['admin.tasks.result']()}>
          {data.result?.texts.map((text, i) => (
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap" key={i}>
              {text}
            </p>
          ))}
          {data.result?.images.map(({ url }, i) => (
            <ResultImage key={url + i} url={url} />
          ))}
          {!data.result?.texts.length && !data.result?.images.length && (
            <p className="text-muted-foreground">
              {m['admin.tasks.unavailable']()}
            </p>
          )}
        </DetailSection>
      )}
    </>
  );
}

function RunDetails({ data }: { data: TaskDetail }) {
  const type = getTaskType(data.typeKey);
  const parameters = Object.entries(
    safeTaskFields(data.parameters, type?.parameterFields ?? [])
  );
  const advice = data.stale
    ? 'advice_stale'
    : data.status === 'failed'
      ? [
          'provider_submission_blocked',
          'provider_generation_blocked',
          'output_blocked',
        ].includes(data.errorCode ?? '')
        ? 'advice_blocked'
        : data.category === 'ai'
          ? 'advice_failed'
          : 'advice_failed_generic'
      : data.creditAudit === 'review'
        ? 'advice_credit'
        : data.anomaly
          ? 'advice_anomaly'
          : undefined;

  async function copyDiagnostics() {
    const {
      id,
      typeKey,
      status,
      stage,
      progress,
      createdAt,
      updatedAt,
      deadlineAt,
    } = data;
    const diagnosis = {
      id,
      typeKey: data.typeKey,
      status,
      stage,
      progress,
      createdAt,
      updatedAt,
      deadlineAt,
      ...safeTaskFields(data, ['errorCode', 'anomaly']),
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagnosis, null, 2));
      toast.success(m['admin.tasks.diagnostics_copied']());
    } catch {
      toast.error(m['admin.agent.copy_failed']());
    }
  }

  return (
    <div className="space-y-4">
      <DetailSection title={m['admin.tasks.info']()}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <TaskStatusBadge status={data.status} />
            {data.userType === 'guest' && <GuestBadge />}
          </div>
          <Button variant="outline" size="sm" onClick={copyDiagnostics}>
            <Copy aria-hidden="true" className="size-3.5" />
            {m['admin.tasks.copy_diagnostics']()}
          </Button>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          <IdField title={m['admin.tasks.id']()} value={data.id} />
          <IdField
            title={m['admin.tasks.request_id']()}
            value={data.requestId}
          />
          <Field title={m['admin.tasks.typeKey']()}>
            {taskTypeLabel(data.typeKey)}
          </Field>
          <Field title={m['admin.tasks.category']()}>
            {taskCodeLabel(data.category)}
          </Field>
          <Field title={m['admin.tasks.user']()}>
            {data.userId &&
            data.userType === 'guest' &&
            data.guestEmail !== undefined ? (
              <UserCell
                userId={data.userId}
                userType={data.userType}
                email={data.email}
                guestEmail={data.guestEmail}
                name={data.name}
              />
            ) : (
              data.email || data.userId
            )}
          </Field>
          <Field title={m['admin.tasks.source']()}>
            {taskCodeLabel(data.source)}
          </Field>
          <IdField
            title={m['admin.tasks.business_id']()}
            value={data.businessId}
          />
          <IdField
            title={m['admin.tasks.external']()}
            value={data.providerTaskId}
          />
          <Field title={m['admin.tasks.provider']()}>{data.provider}</Field>
          <Field title={m['admin.tasks.model']()}>{data.model}</Field>
          <Field title={m['admin.tasks.duration']()}>
            {taskDuration(data)}
          </Field>
          <Field title={m['admin.tasks.created']()}>
            {taskDate(data.createdAt)}
          </Field>
          <Field title={m['admin.tasks.updated']()}>
            {taskDate(data.updatedAt)}
          </Field>
          <Field title={m['admin.tasks.started']()}>
            {taskDate(data.startedAt)}
          </Field>
          <Field title={m['admin.tasks.finished']()}>
            {taskDate(data.finishedAt)}
          </Field>
          <Field title={m['admin.tasks.deadline']()}>
            {taskDate(data.deadlineAt)}
          </Field>
        </dl>
      </DetailSection>
      <DetailSection title={m['admin.tasks.progress']()}>
        <p className="flex justify-between gap-2">
          <span>{taskCodeLabel(data.stage)}</span>
          {data.progress != null && (
            <span className="tabular-nums">{data.progress}%</span>
          )}
        </p>
        {data.progress == null ? (
          <p className="text-muted-foreground text-xs">
            {m['admin.tasks.progress_unknown']()}
          </p>
        ) : (
          <progress
            className="accent-primary block h-2 w-full"
            max={100}
            value={data.progress}
            aria-label={m['admin.tasks.progress']()}
          />
        )}
      </DetailSection>
      {advice && (
        <DetailSection title={m['admin.tasks.advice']()}>
          <div className="rounded-md bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
            {data.errorCode && (
              <p className="font-mono text-xs">
                {taskCodeLabel(data.errorCode)} · {data.errorCode}
              </p>
            )}
            {data.anomaly && data.anomaly !== data.errorCode && (
              <p className="font-mono text-xs">{taskCodeLabel(data.anomaly)}</p>
            )}
            <p>{taskLabel(advice)}</p>
          </div>
        </DetailSection>
      )}
      {parameters.length > 0 && (
        <DetailSection title={m['admin.tasks.parameters']()}>
          <dl className="grid grid-cols-2 gap-3">
            {parameters.map(([key, value]) => (
              <Field key={key} title={key}>
                <code>{String(value)}</code>
              </Field>
            ))}
          </dl>
        </DetailSection>
      )}
    </div>
  );
}

function TaskDetailContent({
  task,
  viewer,
  refreshMs,
}: {
  task: TaskRow;
  viewer: string;
  refreshMs: number | false;
}) {
  const query = useQuery({
    queryKey: ['admin-task', viewer, task.id],
    queryFn: ({ signal }) =>
      apiGet<TaskDetail>('/api/admin/tasks/' + encodeURIComponent(task.id), {
        signal,
      }),
    refetchInterval: refreshMs,
    refetchOnWindowFocus: false,
    gcTime: 0,
    retry: false,
  });
  const data = query.data;
  if (query.isError) {
    return (
      <div className="space-y-2 px-4 sm:px-6">
        <p role="alert" className="text-destructive">
          {m['admin.tasks.error']()}
        </p>
        <Button size="sm" variant="outline" onClick={() => query.refetch()}>
          {m['admin.tasks.refresh']()}
        </Button>
      </div>
    );
  }
  if (!data)
    return (
      <p role="status" className="px-4 sm:px-6">
        {m['admin.tasks.loading']()}
      </p>
    );
  return (
    <div className="grid min-h-0 gap-4 overflow-y-auto px-4 pb-6 sm:px-6 md:grid-cols-2">
      <RunDetails data={data} />
      <div className="min-w-0 space-y-4">
        <TaskTimeline id={data.id} viewer={viewer} refreshMs={refreshMs} />
        {data.category === 'ai' && <AiDetails data={data} />}
      </div>
    </div>
  );
}

export function TaskDetailSheet({
  task,
  viewer,
  refreshMs,
  onClose,
}: {
  task?: TaskRow;
  viewer?: string;
  refreshMs: number | false;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={!!task && !!viewer}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-3xl data-[side=right]:lg:max-w-4xl">
        <SheetHeader className="shrink-0 border-b pr-14 sm:px-6">
          <SheetTitle className="text-lg font-semibold">
            {m['admin.tasks.detail']()}
          </SheetTitle>
          <SheetDescription className="[overflow-wrap:anywhere]">
            {task &&
              [
                taskTypeLabel(task.typeKey),
                task.provider,
                task.model,
                task.mediaType,
              ]
                .filter(Boolean)
                .join(' · ')}
          </SheetDescription>
        </SheetHeader>
        {task && viewer && (
          <TaskDetailContent
            key={task.id}
            task={task}
            viewer={viewer}
            refreshMs={refreshMs}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
