import { and, eq, isNull, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, AtomicGuardError, guard } from '@/core/db/atomic';
import { taskEvent, taskRequest, taskRun } from '@/config/db/schema';
import {
  getTaskType,
  taskCode,
  validProviderTaskId,
  validTaskRunId,
} from '@/config/tasks';
import { getUuid, md5 } from '@/lib/hash';
import { taskEntrySchema, type TaskEntry } from '@/lib/task-entry';
import { safeTaskFields } from '@/lib/task-fields';

export type TaskRun = typeof taskRun.$inferSelect;
export type TaskStatus =
  | 'accepted'
  | 'pending'
  | 'processing'
  | 'waiting'
  | 'success'
  | 'failed'
  | 'canceled';
type RequestInput = { typeKey: string; userId?: string; requestId?: string };
type CreateInput = RequestInput & {
  id?: string;
  source?: string;
  entry?: TaskEntry;
  businessId?: string;
  parameters?: unknown;
  provider?: string;
  model?: string;
};
type Change = {
  status?: TaskStatus;
  stage?: string;
  kind?: string;
  progress?: number;
  providerTaskId?: string;
  detail?: unknown;
  anomaly?: string | null;
  errorCode?: string;
  expectedVersion?: number;
};
const terminal = ['success', 'failed', 'canceled'];
const standardStages = [
  'accepted',
  'pending',
  'processing',
  'waiting',
  'success',
  'failed',
  'canceled',
  'validation',
  'input_review',
  'credits',
  'submission',
  'provider_queue',
  'generation',
  'callback',
  'poll',
  'output_review',
  'storage',
  'delivery',
  'reversal',
];
const transitions: Record<string, string[]> = {
  accepted: ['pending', 'processing', 'waiting'],
  pending: ['processing', 'waiting'],
  processing: ['waiting'],
  waiting: ['processing'],
};
function code(value: string) {
  if (!taskCode.test(value)) throw new Error('Invalid task code');
  return value;
}
function providerIdentifier(value: string) {
  if (!validProviderTaskId(value)) throw new Error('Invalid provider task ID');
  return value;
}
function identifier(value: string) {
  if (!/^[a-zA-Z0-9_.:-]{1,191}$/.test(value))
    throw new Error('Invalid task identifier');
  return value;
}
export function beginTaskRequest(input: RequestInput) {
  if (!getTaskType(input.typeKey)) throw new Error('Unregistered task type');
  return {
    id: identifier(input.requestId ?? getUuid()),
    typeKey: input.typeKey,
    userId: input.userId,
    startedAt: new Date(),
  };
}
export async function rejectTaskRequest(
  request: ReturnType<typeof beginTaskRequest>,
  failure: { stage: string; reason: string }
) {
  const now = new Date();
  const stage = code(failure.stage),
    reason = code(failure.reason);
  const aggregate = !request.userId;
  const id = aggregate
    ? 'anon:' +
      md5([Math.floor(+now / 60000), request.typeKey, stage, reason].join(':'))
    : request.id;
  const values = {
    id,
    userId: request.userId,
    typeKey: request.typeKey,
    stage,
    reason,
    durationMs: Math.max(0, Math.min(2147483647, +now - +request.startedAt)),
    createdAt: now,
  };
  const insert = db().insert(taskRequest).values(values);
  const set = {
    occurrences: aggregate
      ? sql`${taskRequest.occurrences}+1`
      : sql`${taskRequest.occurrences}`,
  };
  await insert.onConflictDoUpdate({ target: taskRequest.id, set });
}
export function planTaskRun(
  input: CreateInput,
  status: TaskStatus = 'accepted',
  stage = 'accepted',
  prior: { kind: string; stage: string; at: Date; detail?: unknown }[] = []
) {
  const type = getTaskType(input.typeKey);
  if (!type) throw new Error('Unregistered task type');
  for (const value of [input.provider, input.model])
    if (
      value &&
      (!/^[a-zA-Z0-9_.:/@-]{1,191}$/.test(value) || value.includes('://'))
    )
      throw new Error('Invalid provider or model');
  const now = new Date();
  const id = identifier(input.id ?? getUuid());
  if (!validTaskRunId(id)) throw new Error('Reserved task ID');
  const run: TaskRun = {
    id,
    requestId: identifier(input.requestId ?? getUuid()),
    userId: input.userId ?? null,
    typeKey: type.key,
    category: type.category,
    status,
    stage: code(stage),
    source: input.source ? code(input.source) : null,
    businessId: input.businessId ? identifier(input.businessId) : null,
    parameters: JSON.stringify({
      ...safeTaskFields(input.parameters, type.parameterFields),
      entry: input.entry && taskEntrySchema.parse(input.entry),
    }),
    provider: input.provider ?? null,
    model: input.model ?? null,
    providerTaskId: null,
    progress: null,
    createdAt: now,
    updatedAt: now,
    startedAt: status === 'processing' ? now : null,
    finishedAt: null,
    deadlineAt: new Date(+now + type.timeoutSeconds * 1000),
    deletedAt: null,
    errorCode: null,
    anomaly: null,
    version: prior.length,
  };
  const events = [
    ...prior,
    { kind: 'created', stage, at: now, detail: undefined },
  ].map((e, version) => ({
    id: getUuid(),
    runId: run.id,
    kind: code(e.kind),
    stage: code(e.stage),
    status: version === prior.length ? status : 'accepted',
    version,
    createdAt: e.at,
    detail: JSON.stringify(safeTaskFields(e.detail)),
  }));
  return {
    run,
    steps: (q: any) => [
      q.insert(taskRun).values(run),
      ...events.map((e) => q.insert(taskEvent).values(e)),
    ],
  };
}
export async function createTaskRun(input: CreateInput) {
  if (getTaskType(input.typeKey)?.category === 'ai')
    throw new Error('Use the AI task service');
  const plan = planTaskRun(input);
  await atomic(plan.steps);
  return plan.run;
}
export async function findTaskRun(id: string): Promise<TaskRun | undefined> {
  const [run] = await db()
    .select()
    .from(taskRun)
    .where(and(eq(taskRun.id, id), isNull(taskRun.deletedAt)))
    .limit(1);
  return run;
}
export function planTaskTransition(
  run: TaskRun,
  change: Change & { reversedCredits?: number }
) {
  const status = change.status ?? run.status;
  if (
    terminal.includes(run.status) ||
    (change.expectedVersion !== undefined &&
      change.expectedVersion !== run.version)
  )
    throw new AtomicGuardError('Task already changed');
  const finished = terminal.includes(status);
  if (
    !finished &&
    status !== run.status &&
    !transitions[run.status]?.includes(status)
  )
    throw new Error('Invalid task transition');
  if (
    change.progress !== undefined &&
    (!Number.isInteger(change.progress) ||
      change.progress < 0 ||
      change.progress > 100 ||
      change.progress < (run.progress ?? 0))
  )
    throw new Error('Invalid task progress');
  if (
    change.providerTaskId &&
    run.providerTaskId &&
    run.providerTaskId !== change.providerTaskId
  )
    throw new Error('Provider task already bound');
  const stage = code(
    change.stage ?? (change.status && !finished ? status : run.stage)
  );
  if (
    stage !== run.stage &&
    !standardStages.includes(stage) &&
    !getTaskType(run.typeKey)?.stages.includes(stage)
  )
    throw new Error('Unregistered task stage');
  const now = new Date();
  const update = {
    status,
    stage,
    version: run.version + (change.reversedCredits ? 2 : 1),
    updatedAt: now,
    startedAt:
      run.startedAt ??
      (['processing', 'waiting'].includes(status) ? now : null),
    finishedAt: finished ? now : null,
    progress: status === 'success' ? 100 : (change.progress ?? run.progress),
    providerTaskId: change.providerTaskId
      ? providerIdentifier(change.providerTaskId)
      : run.providerTaskId,
    errorCode: change.errorCode ? code(change.errorCode) : null,
    anomaly:
      change.anomaly === undefined
        ? finished
          ? null
          : run.anomaly
        : change.anomaly && code(change.anomaly),
  };
  const event = {
    id: getUuid(),
    runId: run.id,
    kind: code(change.kind ?? (finished ? status : stage)),
    stage,
    status,
    version: update.version,
    createdAt: now,
    detail: JSON.stringify(safeTaskFields(change.detail)),
  };
  const where = eq(taskRun.id, run.id);
  return (q: any) => [
    guard({
      table: taskRun,
      column: 'status',
      where,
      require: and(
        eq(taskRun.version, run.version),
        eq(taskRun.status, run.status),
        isNull(taskRun.deletedAt)
      )!,
      message: 'Task already changed',
    }),
    q.update(taskRun).set(update).where(where),
    !!change.reversedCredits &&
      q.insert(taskEvent).values({
        id: getUuid(),
        runId: run.id,
        kind: 'reversal',
        stage: 'reversal',
        status,
        createdAt: now,
        version: run.version + 1,
        detail: JSON.stringify({ credits: change.reversedCredits }),
      }),
    q.insert(taskEvent).values(event),
  ];
}
export async function transitionTask(id: string, change: Change) {
  const run = await findTaskRun(id);
  if (!run) throw new Error('Task not found');
  if (terminal.includes(run.status) && change.status === run.status) return run;
  if (
    run.category === 'ai' &&
    change.status &&
    terminal.includes(change.status)
  )
    throw new Error('Use the AI task service');
  try {
    await atomic(planTaskTransition(run, change));
  } catch (error) {
    if (
      error instanceof AtomicGuardError &&
      change.status &&
      terminal.includes(change.status)
    ) {
      const latest = await findTaskRun(id);
      if (latest?.status === change.status) return latest;
    }
    throw error;
  }
  return findTaskRun(id);
}
export const recordTaskEvent = (id: string, kind: string, detail?: unknown) =>
  transitionTask(id, { kind, detail });
export const reportTaskProgress = (id: string, progress: number) =>
  transitionTask(id, { kind: 'progress', progress, detail: { progress } });
export const completeTask = (id: string) =>
  transitionTask(id, { status: 'success' });
export const failTask = (id: string, errorCode: string) =>
  transitionTask(id, { status: 'failed', errorCode, detail: { errorCode } });
export const cancelTask = (id: string) =>
  transitionTask(id, { status: 'canceled' });
