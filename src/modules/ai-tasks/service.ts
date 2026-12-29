import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';

import type { ProviderDiagnostics } from '@/core/ai/provider-diagnostics';
import { db } from '@/core/db';
import { atomic, AtomicGuardError, guard } from '@/core/db/atomic';
import { campaignCost, row, settlement } from '@/core/guest-ledger';
import type { ModerationImageType } from '@/core/moderation';
import {
  beginTaskRequest,
  findTaskRun,
  planTaskRun,
  planTaskTransition,
  rejectTaskRequest,
} from '@/core/tasks';
import { envConfigs } from '@/config';
import {
  aiTask,
  credit,
  promotionReservation,
  taskRun,
} from '@/config/db/schema';
import type { ModerationPlan } from '@/config/moderation';
import { getTaskType, validProviderTaskId } from '@/config/tasks';
import {
  CreditSpendBudgetError,
  planConsume,
  planRevoke,
} from '@/modules/credits/service';
import { getUuid } from '@/lib/hash';

export enum AITaskStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  SUCCESS = 'success',
  FAILED = 'failed',
  CANCELED = 'canceled',
}

export type AITask = typeof aiTask.$inferSelect;
export const MODERATED_AI_TASK_SCENE = 'moderated_ai_task';

export type ApprovedTaskResult = {
  texts: readonly string[];
  images: readonly { storageKey: string; mimeType: ModerationImageType }[];
};

export const moderatedTaskFailures = [
  'provider_submission_blocked',
  'provider_generation_blocked',
  'provider_rejected',
  'output_blocked',
  'moderation_unavailable',
  'generation_failed',
  'result_unavailable',
] as const;
export type ModeratedTaskFailure = (typeof moderatedTaskFailures)[number];
export const reviewFailures = [
  'block',
  'review_unavailable',
  'review_pending',
  'review_unsupported',
] as const;

export type TaskModerationPolicy = ModerationPlan | 'off';

export async function planTaskCharge(
  request: ReturnType<typeof beginTaskRequest>,
  params: Parameters<typeof planConsume>[0]
) {
  try {
    return await planConsume(params);
  } catch (error) {
    if (error instanceof CreditSpendBudgetError)
      await rejectTaskRequest(request, {
        stage: 'credits',
        reason: error.code,
      }).catch(() => {});
    throw error;
  }
}

/**
 * Create an AI task with optional credit consumption.
 */
export async function createTask(params: {
  reservationId?: string;
  // Charged atomically with the paid guest reservation before input review.
  reservedCreditId?: string;
  userId: string;
  mediaType: string;
  provider: string;
  model: string;
  prompt: string;
  costCredits?: number;
  options?: any;
  typeKey?: string;
  request?: ReturnType<typeof beginTaskRequest>;
  source?: string;
  businessId?: string;
  moderated?: boolean;
  moderationPolicy?: TaskModerationPolicy;
  moderationInputRequestIds?: string[];
  pollingKey?: string;
}): Promise<AITask> {
  const {
    userId,
    mediaType,
    provider,
    model,
    prompt,
    costCredits,
    moderated,
    moderationPolicy,
    moderationInputRequestIds,
  } = params;

  const request =
    params.request ??
    beginTaskRequest({ typeKey: params.typeKey ?? 'ai', userId });
  if (
    request.userId !== userId ||
    getTaskType(request.typeKey)?.category !== 'ai'
  )
    throw new Error('Invalid AI task request');
  async function insufficient(): Promise<never> {
    await rejectTaskRequest(request, {
      stage: 'credits',
      reason: 'insufficient_credits',
    }).catch(() => {});
    throw new Error('Insufficient credits');
  }
  // No arbitrary credit ID may bypass consumption. A prior charge must be
  // active and belong to this exact server-generated guest reservation.
  const reservedId = params.reservedCreditId;
  if (reservedId) {
    if (!params.reservationId || !moderated || !costCredits || costCredits <= 0)
      return insufficient();
    const charge = await row(credit, reservedId);
    if (
      !charge ||
      charge.userId !== userId ||
      charge.status !== 'active' ||
      charge.transactionType !== 'consume' ||
      charge.transactionScene !== 'ai_task' ||
      charge.credits !== -costCredits ||
      charge.metadata !== JSON.stringify({ taskId: params.reservationId })
    )
      return insufficient();
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const taskData: typeof aiTask.$inferInsert = {
      id: params.reservationId ?? getUuid(),
      userId,
      mediaType,
      provider,
      model,
      prompt,
      status: moderated ? AITaskStatus.PROCESSING : AITaskStatus.PENDING,
      scene: moderated ? MODERATED_AI_TASK_SCENE : undefined,
      costCredits: costCredits || 0,
    };

    // Plan the credit charge first, then write the task and the charge in one
    // atomic step (D1-safe) — never a task without its charge or vice versa.
    const plan =
      !params.reservedCreditId && costCredits && costCredits > 0
        ? await planTaskCharge(request, {
            userId,
            credits: costCredits,
            scene: 'ai_task',
            description: `AI ${mediaType} generation`,
            metadata: JSON.stringify({ taskId: taskData.id }),
          })
        : undefined;
    if (plan === null) return insufficient();
    taskData.creditId = params.reservedCreditId ?? plan?.consumedCredit.id;
    if (plan || moderated) {
      taskData.taskInfo = JSON.stringify({
        creditId: taskData.creditId,
        guestReservation: params.reservationId ? true : undefined,
        taskNotice: moderated ? 1 : undefined,
        pollingKey: moderated ? params.pollingKey : undefined,
        moderation: moderated
          ? {
              input: moderationPolicy === 'off' ? 'disabled' : 'allow',
              policy: moderationPolicy,
              inputRequestIds: moderationInputRequestIds,
            }
          : undefined,
      });
    }

    const now = new Date();
    const run = planTaskRun(
      {
        id: taskData.id,
        requestId: request.id,
        userId,
        typeKey: request.typeKey,
        provider,
        model,
        parameters: params.options,
        source: params.source,
        businessId: params.businessId,
      },
      moderated ? 'processing' : 'pending',
      moderated ? 'submission' : 'pending',
      [
        { kind: 'received', stage: 'validation', at: request.startedAt },
        ...(moderated
          ? [
              {
                kind: 'input_review',
                stage: 'input_review',
                at: now,
                detail: {
                  review: moderationPolicy === 'off' ? 'disabled' : 'allow',
                },
              },
            ]
          : []),
        ...(taskData.creditId
          ? [
              {
                kind: 'charged',
                stage: 'credits',
                at: now,
                detail: { credits: costCredits },
              },
            ]
          : []),
      ]
    );
    try {
      await atomic((q) => [
        reservedId &&
          guard({
            table: credit,
            column: 'userId',
            where: eq(credit.id, reservedId),
            require: eq(credit.status, 'active'),
            message: 'Inactive guest charge',
          }),
        q.insert(aiTask).values(taskData),
        ...run.steps(q),
        ...(plan ? plan.steps(q) : []),
      ]);
    } catch (error) {
      // A concurrent spend drained the grants we planned on: re-plan.
      if (error instanceof AtomicGuardError) continue;
      throw error;
    }

    const [task] = await db()
      .select()
      .from(aiTask)
      .where(eq(aiTask.id, taskData.id))
      .limit(1);
    return task;
  }
  return insufficient();
}

/**
 * Update task status. Revokes credits on failure.
 */
export async function updateTask(params: {
  taskId: string;
  status: AITaskStatus;
  taskResult?: any;
  providerTaskId?: string;
  detail?: unknown;
}) {
  const { taskId, status, taskResult } = params;

  const [task] = await db()
    .select()
    .from(aiTask)
    .where(eq(aiTask.id, taskId))
    .limit(1);

  if (!task) throw new Error('Task not found');
  if (task.scene === MODERATED_AI_TASK_SCENE) {
    throw new Error('Use the moderation workflow to update this task');
  }

  if (task.deletedAt) throw new Error('Task not found');
  if (
    task.status === status &&
    status !== 'processing' &&
    !(status === 'pending' && params.providerTaskId)
  )
    return;
  if (['success', 'failed', 'canceled'].includes(task.status))
    throw new Error('Task already finished');
  const run = await findTaskRun(taskId);
  const creditId =
    task.creditId ??
    (task.taskInfo ? JSON.parse(task.taskInfo).creditId : undefined);
  const refund =
    status === AITaskStatus.FAILED && creditId
      ? await planRevoke(creditId, task)
      : undefined;
  const transition = run
    ? planTaskTransition(run, {
        status,
        providerTaskId: params.providerTaskId,
        detail: params.detail,
        reversedCredits: refund ? task.costCredits : undefined,
        errorCode: status === 'failed' ? 'generation_failed' : undefined,
      })
    : undefined;
  const where = eq(aiTask.id, taskId);
  try {
    await atomic((q) => [
      guard({
        table: aiTask,
        column: 'userId',
        where,
        require: and(
          eq(aiTask.status, task.status),
          ne(aiTask.scene, MODERATED_AI_TASK_SCENE),
          isNull(aiTask.deletedAt)
        )!,
        message: 'AI task changed',
      }),
      q
        .update(aiTask)
        .set({
          status,
          ...(params.providerTaskId ? { taskId: params.providerTaskId } : {}),
          ...(taskResult !== undefined
            ? { taskResult: JSON.stringify(taskResult) }
            : {}),
        })
        .where(where),
      ...(refund?.steps(q) ?? []),
      ...(transition?.(q) ?? []),
    ]);
  } catch (error) {
    if (
      error instanceof AtomicGuardError &&
      (await findTask(taskId))?.status === status
    )
      return;
    throw error;
  }
}

export async function bindModeratedProviderTask(
  taskId: string,
  providerTaskId: string,
  durationMs?: number
) {
  if (!validProviderTaskId(providerTaskId)) {
    throw new Error('Invalid provider task ID');
  }
  const run = await findTaskRun(taskId);
  const transition = run
    ? planTaskTransition(run, {
        status: 'waiting',
        stage: 'callback',
        kind: 'provider_accepted',
        detail: { durationMs },
        providerTaskId,
      })
    : undefined;
  const where = eq(aiTask.id, taskId);
  await atomic((q) => [
    guard({
      table: aiTask,
      column: 'userId',
      where,
      require: moderatedTaskInProgress(null),
      message: 'Task can no longer be bound to a provider',
    }),
    q.update(aiTask).set({ taskId: providerTaskId }).where(where),
    ...(transition?.(q) ?? []),
  ]);
}

function moderatedTaskInProgress(providerTaskId: string | null) {
  return and(
    eq(aiTask.scene, MODERATED_AI_TASK_SCENE),
    eq(aiTask.status, AITaskStatus.PROCESSING),
    isNull(aiTask.deletedAt),
    providerTaskId === null
      ? isNull(aiTask.taskId)
      : eq(aiTask.taskId, providerTaskId)
  )!;
}

// Keep the hold intact. Persist the stop signal alongside the shared task
// anomaly so a restart, manual refresh or duplicate callback cannot replay work.
export async function needsCostReview(task: AITask, actual?: number) {
  const info = JSON.parse(task.taskInfo ?? '{}');
  if (info.costReview) return true;
  if (!info.guestReservation || actual === undefined) return false;
  const r = await row(promotionReservation, task.id);
  if (!r || r.state !== 'held') return true;
  if (campaignCost(r, actual) !== null) return false;
  const run = await findTaskRun(task.id);
  if (!run) throw Error('Missing task run');
  const transition = planTaskTransition(run, {
    status: 'waiting',
    stage: 'credits',
    kind: 'cost_review',
    anomaly: 'cost_review',
  });
  const where = eq(aiTask.id, task.id);
  await atomic((q) => [
    guard({
      table: aiTask,
      column: 'userId',
      where,
      require: moderatedTaskInProgress(task.taskId),
      message: 'Task changed',
    }),
    q
      .update(aiTask)
      .set({ taskInfo: JSON.stringify({ ...info, costReview: true }) })
      .where(where),
    ...transition(q),
  ]);
  return true;
}

/** Internal persistence step. Call only with a verdict from the server workflow. */
export async function finishModeratedTask(
  task: AITask,
  completion: (
    | { result: ApprovedTaskResult }
    | {
        failure: ModeratedTaskFailure;
        stage?:
          | 'submission'
          | 'generation'
          | 'output_review'
          | 'storage'
          | 'input_review';
        diagnostics?: ProviderDiagnostics;
        review?: (typeof reviewFailures)[number];
      }
  ) & { outputRequestIds?: string[]; actualCost?: number }
) {
  const success = 'result' in completion;
  const info = JSON.parse(task.taskInfo ?? '{}');
  const settle = info.guestReservation
    ? await settlement(task.id, success, completion.actualCost)
    : undefined;
  const creditId = task.creditId ?? info.creditId;
  const refund =
    !success && creditId ? await planRevoke(creditId, task) : undefined;
  const run = await findTaskRun(task.id);
  if (run && ['success', 'failed', 'canceled'].includes(run.status)) return;
  const transition = run
    ? planTaskTransition(run, {
        status: success ? 'success' : 'failed',
        stage: success ? 'delivery' : (completion.stage ?? run.stage),
        kind: success ? 'delivered' : 'failed',
        reversedCredits: refund ? task.costCredits : undefined,
        errorCode: success ? undefined : completion.failure,
        detail: success
          ? {
              resultCount:
                completion.result.texts.length +
                completion.result.images.length,
            }
          : {
              ...completion.diagnostics,
              review: completion.review,
              source: completion.diagnostics
                ? 'provider'
                : completion.review
                  ? 'site'
                  : undefined,
              errorCode: completion.failure,
              credits: refund ? task.costCredits : 0,
            },
      })
    : undefined;
  const where = eq(aiTask.id, task.id);

  try {
    await atomic((q) => [
      guard({
        table: aiTask,
        column: 'userId',
        where,
        require: moderatedTaskInProgress(task.taskId),
        message: 'Moderated task is no longer processing',
      }),
      ...(refund?.steps(q) ?? []),
      ...(settle?.(q) ?? []),
      ...(transition?.(q) ?? []),
      q
        .update(aiTask)
        .set({
          status: success ? AITaskStatus.SUCCESS : AITaskStatus.FAILED,
          taskInfo: JSON.stringify({
            ...info,
            moderation: {
              ...info.moderation,
              output: success
                ? info.moderation?.policy === 'off'
                  ? 'disabled'
                  : 'allow'
                : completion.stage === 'output_review'
                  ? completion.review
                  : undefined,
              failure: success ? undefined : completion.failure,
              outputRequestIds: completion.outputRequestIds,
            },
          }),
          taskResult: success ? JSON.stringify(completion.result) : null,
        })
        .where(where),
    ]);
  } catch (error) {
    if (error instanceof AtomicGuardError) {
      const latest = await findTask(task.id);
      if (
        latest?.scene === MODERATED_AI_TASK_SCENE &&
        (latest.status === AITaskStatus.SUCCESS ||
          latest.status === AITaskStatus.FAILED)
      )
        return;
    }
    throw error;
  }
}

/** Internal receipt lookup. Never return these fields from a client API. */
export async function processingModeratedReceipts(
  provider: string,
  filter: { after?: string; id?: string; userId?: string } = {}
) {
  return db()
    .select({
      id: aiTask.id,
      taskInfo: aiTask.taskInfo,
      providerTaskId: aiTask.taskId,
      model: aiTask.model,
      createdAt: aiTask.createdAt,
    })
    .from(aiTask)
    .innerJoin(
      taskRun,
      and(
        eq(taskRun.id, aiTask.id),
        eq(taskRun.userId, aiTask.userId),
        eq(taskRun.provider, aiTask.provider),
        eq(taskRun.providerTaskId, aiTask.taskId),
        eq(taskRun.model, aiTask.model)
      )
    )
    .where(
      and(
        eq(aiTask.provider, provider),
        eq(aiTask.scene, MODERATED_AI_TASK_SCENE),
        eq(aiTask.status, AITaskStatus.PROCESSING),
        isNull(aiTask.deletedAt),
        isNotNull(aiTask.taskId),
        isNull(taskRun.anomaly),
        isNull(taskRun.deletedAt),
        inArray(taskRun.status, ['waiting', 'processing']),
        filter.id !== undefined ? eq(aiTask.id, filter.id) : undefined,
        filter.userId !== undefined
          ? eq(aiTask.userId, filter.userId)
          : undefined,
        filter.after !== undefined ? gt(aiTask.id, filter.after) : undefined
      )
    )
    .orderBy(asc(aiTask.id))
    .limit(50);
}

const finishedStatuses = ['success', 'failed', 'canceled'];

// Moderated task metadata is written by this service as JSON text. Match a
// top-level numeric marker so key order, whitespace and nested values do not
// affect which notices are shown.
function unreadNotice() {
  const info = aiTask.taskInfo;
  const flag = ['d1', 'sqlite', 'turso'].includes(envConfigs.database_provider)
    ? sql`case when json_valid(${info})
        then json_type(${info}, '$.taskNotice') in ('integer', 'real')
          and json_extract(${info}, '$.taskNotice') = 1
        else false end`
    : envConfigs.database_provider === 'mysql'
      ? sql`case when json_valid(${info})
        then json_type(json_extract(${info}, '$.taskNotice')) in ('INTEGER','DOUBLE')
          and json_extract(${info}, '$.taskNotice') = 1
        else false end`
      : sql`case when pg_catalog.pg_input_is_valid(${info}, 'jsonb')
        then (${info}::jsonb -> 'taskNotice') = '1'::jsonb
        else false end`;
  return sql`case when ${and(
    eq(aiTask.scene, MODERATED_AI_TASK_SCENE),
    inArray(aiTask.status, finishedStatuses)
  )} then ${flag} else false end`;
}

function unreadTaskInfo(task: Pick<AITask, 'status' | 'taskInfo'>) {
  if (!task.taskInfo || !finishedStatuses.includes(task.status)) return;
  try {
    const info: Record<string, unknown> | null = JSON.parse(task.taskInfo);
    if (info?.taskNotice === 1) return info;
  } catch {
    // Legacy malformed metadata carries no readable notice.
  }
}

export function hasUnreadTaskNotice(task: Pick<AITask, 'status' | 'taskInfo'>) {
  return unreadTaskInfo(task) !== undefined;
}

// Older PostgreSQL releases cannot safely cast arbitrary text to JSONB.
// Cache the capability on this DB handle only, never across databases.
const pgNoticeValidation = new WeakMap<object, boolean>();
async function needsNoticeScan(q: ReturnType<typeof db>) {
  if (envConfigs.database_provider !== 'postgresql') return false;
  const cached = pgNoticeValidation.get(q);
  if (cached !== undefined) return !cached;
  const [row] = await q.execute(
    sql`select to_regprocedure('pg_catalog.pg_input_is_valid(text,text)') is not null as supported`
  );
  pgNoticeValidation.set(q, row.supported);
  return !row.supported;
}

/**
 * Get tasks for a user.
 */
export async function ownerTaskRows(
  userId: string,
  filter: 'inbox' | 'active' | 'completed' | 'all',
  page = 1,
  id?: string
): Promise<
  Array<
    Pick<AITask, 'id' | 'status' | 'mediaType' | 'createdAt'> &
      Pick<
        typeof taskRun.$inferSelect,
        'stage' | 'anomaly' | 'progress' | 'finishedAt' | 'typeKey'
      >
  >
> {
  const active = inArray(aiTask.status, ['processing', 'pending']);
  const q = db();
  const scan = filter === 'inbox' && (await needsNoticeScan(q));
  const query = q
    .select({
      ...(scan ? { taskInfo: aiTask.taskInfo } : {}),
      id: aiTask.id,
      status: aiTask.status,
      mediaType: aiTask.mediaType,
      createdAt: aiTask.createdAt,
      stage: taskRun.stage,
      anomaly: taskRun.anomaly,
      progress: taskRun.progress,
      finishedAt: taskRun.finishedAt,
      typeKey: taskRun.typeKey,
    })
    .from(aiTask)
    .innerJoin(
      taskRun,
      and(eq(taskRun.id, aiTask.id), eq(taskRun.userId, aiTask.userId))
    )
    .where(
      and(
        eq(aiTask.userId, userId),
        eq(aiTask.scene, MODERATED_AI_TASK_SCENE),
        isNull(aiTask.deletedAt),
        isNull(taskRun.deletedAt),
        id ? eq(aiTask.id, id) : undefined,
        filter === 'inbox'
          ? scan
            ? undefined
            : or(active, unreadNotice())
          : filter === 'active'
            ? active
            : filter === 'completed'
              ? eq(aiTask.status, 'success')
              : undefined
      )
    )
    .orderBy(desc(aiTask.createdAt), desc(aiTask.id));
  if (scan) {
    const rows: (Pick<AITask, 'taskInfo' | 'status'> &
      Awaited<ReturnType<typeof ownerTaskRows>>[number])[] = await query;
    return rows
      .filter(
        (row) =>
          ['processing', 'pending'].includes(row.status) ||
          hasUnreadTaskNotice(row)
      )
      .map(({ taskInfo, ...row }) => row);
  }
  return filter === 'inbox' ? query : query.limit(21).offset((page - 1) * 20);
}

export async function readTaskNotice(userId: string, id: string) {
  const task = await findTask(id, userId);
  if (!task || task.scene !== MODERATED_AI_TASK_SCENE) return false;
  if (
    !task.taskInfo ||
    !['success', 'failed', 'canceled'].includes(task.status)
  )
    return true;
  const info = unreadTaskInfo(task);
  if (info)
    await db()
      .update(aiTask)
      .set({
        taskInfo: JSON.stringify({ ...info, taskNotice: 0 }),
        updatedAt: task.updatedAt,
      })
      .where(
        and(
          eq(aiTask.id, id),
          eq(aiTask.userId, userId),
          eq(aiTask.taskInfo, task.taskInfo),
          eq(aiTask.status, task.status),
          isNull(aiTask.deletedAt)
        )
      );
  return true;
}

export async function getTasks(params: {
  userId: string;
  mediaType?: string;
  status?: string;
  page?: number;
  limit?: number;
}): Promise<AITask[]> {
  const { userId, mediaType, status, page = 1, limit = 20 } = params;

  return db()
    .select()
    .from(aiTask)
    .where(
      and(
        eq(aiTask.userId, userId),
        mediaType ? eq(aiTask.mediaType, mediaType) : undefined,
        status ? eq(aiTask.status, status) : undefined,
        isNull(aiTask.deletedAt)
      )
    )
    .orderBy(desc(aiTask.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);
}

/**
 * Find task by ID.
 */
export async function findTask(
  taskId: string,
  userId?: string
): Promise<AITask | undefined> {
  const [result] = await db()
    .select()
    .from(aiTask)
    .where(
      userId === undefined
        ? eq(aiTask.id, taskId)
        : and(
            eq(aiTask.id, taskId),
            eq(aiTask.userId, userId),
            isNull(aiTask.deletedAt)
          )
    )
    .limit(1);
  return result;
}
