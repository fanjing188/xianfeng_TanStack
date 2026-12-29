import { safeTaskFields, taskDetailFields } from './task-fields';

export type StepOutcome =
  | 'passed'
  | 'failed'
  | 'started'
  | 'processing'
  | 'waiting'
  | 'unconfirmed'
  | 'skipped'
  | 'canceled'
  | 'recorded';

export type TaskLogEvent = {
  id: string;
  kind: string;
  stage: string;
  status: string;
  detail: unknown;
  createdAt: string;
};

type Fields = ReturnType<typeof safeTaskFields>;
type EventIdentity = Pick<TaskLogEvent, 'kind' | 'stage' | 'status'>;

// The status snapshot describes the run, not necessarily this particular step.
export function stepOutcome(
  { kind, stage, status }: EventIdentity,
  detail: Fields,
  moderated = false
): StepOutcome {
  // The credit ledger and reversal event commit together, even on a failed run.
  if (kind === 'reversal' && stage === 'reversal' && !detail.errorCode)
    return 'passed';
  if (kind === 'submission_unknown' || kind === 'cost_review')
    return 'unconfirmed';
  if (status === 'canceled' || kind === 'canceled') return 'canceled';
  if (status === 'failed' || kind === 'failed') return 'failed';
  if (detail.review === 'disabled') return 'skipped';
  if (detail.review === 'review_pending') return 'unconfirmed';
  if (
    detail.review === 'block' ||
    detail.review === 'review_unavailable' ||
    detail.review === 'review_unsupported'
  )
    return 'failed';

  if (isPoll(kind)) {
    if (
      ['poll_failed', 'poll_error', 'poll_timeout'].includes(kind) ||
      detail.errorCode ||
      Number(detail.httpStatus) >= 400 ||
      ['failed', 'rejected'].includes(String(detail.providerStatus))
    )
      return 'failed';
    if (detail.providerStatus === 'unknown') return 'unconfirmed';
    if (['canceled', 'cancelled'].includes(String(detail.providerStatus)))
      return 'canceled';
    if (['pending', 'waiting'].includes(String(detail.providerStatus)))
      return 'waiting';
    if (detail.providerStatus === 'processing') return 'processing';
    if (
      (Number(detail.httpStatus) >= 200 && Number(detail.httpStatus) < 300) ||
      detail.providerStatus === 'success' ||
      // Moderated jobs log this only after matching a receipt in settleModeratedTask.
      (moderated && kind === 'poll' && stage === 'poll')
    )
      return 'passed';
  }
  switch (kind) {
    case 'accepted':
    case 'received':
    case 'created':
    case 'charged':
    case 'provider_accepted':
    case 'callback_received':
    case 'result_received':
    case 'review_passed':
    case 'storage_saved':
    case 'delivered':
    case 'success':
      return 'passed';
    case 'input_review':
    case 'output_review':
      return detail.review === 'allow' ? 'passed' : 'recorded';
    case 'review_started':
    case 'storage_started':
      return 'started';
    case 'pending':
    case 'waiting':
    case 'provider_queue':
      return 'waiting';
    case 'processing':
    case 'progress':
      return 'processing';
  }
  if (detail.errorCode || Number(detail.httpStatus) >= 400) return 'failed';
  if (status === 'success') return 'passed';
  if (kind === stage) {
    if (status === 'processing') return 'processing';
    if (status === 'pending' || status === 'waiting') return 'waiting';
  }
  return 'recorded';
}

const pollFields = taskDetailFields.filter(
  (key) => !['attempt', 'durationMs', 'elapsedMs'].includes(key)
);

export function isPoll(kind: string) {
  return kind === 'poll' || kind.startsWith('poll_');
}

export function groupTimeline(
  events: TaskLogEvent[],
  run?: { moderation?: unknown; errorCode?: string | null }
) {
  const groups: {
    latest: TaskLogEvent;
    detail: Fields;
    outcome: StepOutcome;
    firstAt: string;
    count: number;
  }[] = [];
  for (const event of events) {
    const prior = groups.at(-1);
    const detail = safeTaskFields(event.detail);
    if (event.kind === 'failed' && !detail.errorCode && run?.errorCode)
      Object.assign(detail, safeTaskFields(run, ['errorCode']));
    const outcome = stepOutcome(event, detail, !!run?.moderation);
    if (
      prior &&
      isPoll(event.kind) &&
      event.kind === prior.latest.kind &&
      event.stage === prior.latest.stage &&
      event.status === prior.latest.status &&
      outcome === prior.outcome &&
      pollFields.every((key) => detail[key] === prior.detail[key])
    ) {
      prior.firstAt = event.createdAt;
      prior.count++;
    } else {
      groups.push({
        latest: { ...event, detail },
        detail,
        outcome,
        firstAt: event.createdAt,
        count: 1,
      });
    }
  }
  return groups;
}

// Only these public milestones may appear in a task owner's detail response.
export type OwnerTaskStep = {
  step:
    | 'acceptance'
    | 'submission'
    | 'generation'
    | 'output_review'
    | 'storage'
    | 'delivery'
    | 'task';
  outcome: Extract<
    StepOutcome,
    'passed' | 'failed' | 'started' | 'unconfirmed' | 'canceled'
  >;
  createdAt: string;
};
