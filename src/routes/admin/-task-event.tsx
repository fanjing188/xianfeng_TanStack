import type { ReactElement, ReactNode } from 'react';
import { ListTree } from 'lucide-react';

import { isPoll, type groupTimeline } from '@/lib/task-timeline';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { StepBadge, TaskStep } from '@/components/task-step';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

import { taskCodeLabel, taskDate, taskStatuses } from './-task-shared';

type Group = ReturnType<typeof groupTimeline>[number];

function stepTitle({ latest: { kind, stage } }: Group) {
  switch (kind) {
    case 'created':
      return m['admin.tasks.event_created']();
    case 'charged':
      return m['admin.tasks.event_charged']();
    case 'progress':
      return m['admin.tasks.event_progress']();
    case 'review_started':
    case 'review_passed':
    case 'storage_started':
    case 'storage_saved':
    case 'submission_unknown':
      return taskCodeLabel(stage);
    case 'success':
    case 'failed':
    case 'canceled':
      return taskStatuses.some((status) => status === stage)
        ? m['admin.tasks.execution']()
        : taskCodeLabel(stage);
    default:
      return taskCodeLabel(kind);
  }
}

function stepHint({ latest, detail, outcome }: Group) {
  if (latest.kind === 'submission_unknown')
    return m['admin.tasks.hint_receipt']();
  if (latest.kind === 'cost_review') return m['admin.tasks.hint_cost']();
  if (outcome !== 'failed') return;
  if (latest.status !== 'failed' && isPoll(latest.kind))
    return ['failed', 'rejected'].includes(String(detail.providerStatus))
      ? m['admin.tasks.hint_provider_status']()
      : m['admin.tasks.hint_poll']();
  switch (detail.reason) {
    case 'rate_limited':
      return m['admin.tasks.hint_rate']();
    case 'provider_auth':
      return m['admin.tasks.hint_auth']();
    case 'provider_quota':
      return m['admin.tasks.hint_quota']();
    case 'invalid_parameters':
      return m['admin.tasks.hint_parameters']();
  }
  if (
    detail.review === 'block' ||
    detail.reason === 'content_policy' ||
    detail.errorCode === 'provider_submission_blocked' ||
    detail.errorCode === 'provider_generation_blocked' ||
    detail.errorCode === 'output_blocked'
  )
    return m['admin.tasks.hint_blocked']();
  if (
    latest.stage === 'generation' &&
    detail.errorCode === 'result_unavailable'
  )
    return m['admin.tasks.hint_invalid_result']();
  if (latest.stage === 'submission') return m['admin.tasks.hint_submission']();
  if (latest.stage === 'generation') return m['admin.tasks.hint_generation']();
  if (latest.stage === 'storage') return m['admin.tasks.hint_storage']();
  if (latest.stage === 'output_review') return m['admin.tasks.hint_review']();
}

function StepDiagnosis({ group }: { group: Group }) {
  const { detail, outcome } = group;
  if (outcome !== 'failed' && outcome !== 'unconfirmed') return null;
  const reasons = [detail.reason, detail.errorCode, detail.review]
    .filter(
      (value): value is string =>
        typeof value === 'string' &&
        !['allow', 'block', 'disabled'].includes(value)
    )
    .map(taskCodeLabel);
  const codes = [
    detail.httpStatus && 'HTTP ' + detail.httpStatus,
    detail.providerCode,
  ].filter(Boolean);
  const hint = stepHint(group);
  if (!reasons.length && !codes.length && !hint) return null;
  return (
    <div className="mt-1.5 space-y-1 text-sm">
      {reasons.length > 0 && <p>{Array.from(new Set(reasons)).join(' · ')}</p>}
      {codes.length > 0 && (
        <p className="text-muted-foreground font-mono text-xs">
          {codes.join(' · ')}
        </p>
      )}
      {hint && (
        <p className="text-muted-foreground text-xs leading-5">{hint}</p>
      )}
    </div>
  );
}

export function TaskEventRow({ group }: { group: Group }) {
  const { latest: event, outcome, detail, firstAt, count } = group;
  const title = stepTitle(group);
  const fieldTitle =
    count > 1
      ? m['admin.tasks.latest_fields']()
      : m['admin.tasks.technical_fields']();
  const date = taskDate(event.createdAt);
  const meta = [
    count > 1 && m['admin.tasks.step_count']({ count }),
    typeof detail.progress === 'number' && detail.progress + '%',
    (event.kind === 'charged' || event.kind === 'reversal') &&
      typeof detail.credits === 'number' &&
      m['admin.tasks.step_credits']({ count: detail.credits }),
    typeof detail.resultCount === 'number' &&
      m['admin.tasks.step_results']({ count: detail.resultCount }),
    typeof detail.durationMs === 'number' && detail.durationMs + ' ms',
  ].filter(Boolean);
  const action = (
    <AdminDetailDialog
      title={fieldTitle + ' · ' + title}
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-7 px-1"
          aria-label={fieldTitle + ' · ' + title}
        >
          <ListTree aria-hidden />
          {fieldTitle}
        </Button>
      }
    >
      <dl className="grid gap-3 text-sm wrap-anywhere sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground mb-1 text-xs">
            {m['admin.tasks.step_outcome']()}
          </dt>
          <dd>
            <StepBadge outcome={outcome} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">
            {m['admin.tasks.event_code']()}
          </dt>
          <dd>
            <code>{event.kind}</code>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">
            {m['admin.tasks.stage']()}
          </dt>
          <dd>
            {taskCodeLabel(event.stage)} · {date}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">
            {m['admin.tasks.status_at_event']()}
          </dt>
          <dd>{taskCodeLabel(event.status)}</dd>
        </div>
        {Object.entries(detail).map(([key, value]) => {
          const label =
            typeof value === 'string' &&
            [
              'reason',
              'source',
              'review',
              'errorCode',
              'providerStatus',
            ].includes(key)
              ? taskCodeLabel(value)
              : String(value);
          return (
            <div key={key}>
              <dt className="text-muted-foreground text-xs">
                {taskCodeLabel(key === 'reason' ? 'failure_reason' : key)}
              </dt>
              <dd>
                {label !== String(value) && label + ' · '}
                <code>{String(value)}</code>
              </dd>
            </div>
          );
        })}
      </dl>
    </AdminDetailDialog>
  );
  return (
    <TaskStep
      title={title}
      outcome={outcome}
      action={action}
      time={
        <span>
          {count > 1 && (
            <>
              {m['admin.tasks.first_event']()} {taskDate(firstAt)}
              <br />
              {m['admin.tasks.last_event']()}{' '}
            </>
          )}
          <time dateTime={event.createdAt}>{date}</time>
        </span>
      }
    >
      <StepDiagnosis group={group} />
      {!!meta.length && (
        <p className="text-muted-foreground mt-1 text-xs">{meta.join(' · ')}</p>
      )}
    </TaskStep>
  );
}

export function AdminDetailDialog({
  trigger,
  title,
  children,
}: {
  trigger: ReactElement;
  title: string;
  children: ReactNode;
}) {
  return (
    <Dialog>
      <DialogTrigger render={trigger} />
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[90dvh] flex-col gap-3 sm:max-w-2xl"
      >
        <DialogTitle className="pr-8 leading-snug wrap-anywhere">
          {title}
        </DialogTitle>
        <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain px-1 py-1">
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}
