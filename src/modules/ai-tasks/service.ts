import { and, desc, eq, isNull, ne, or } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, AtomicGuardError, guard } from '@/core/db/atomic';
import type { ModerationImageType } from '@/core/moderation';
import { aiTask } from '@/config/db/schema';
import type { ModerationPlan } from '@/config/moderation';
import { planConsume, planRevoke, revoke } from '@/modules/credits/service';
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

export type ModeratedTaskFailure =
  | 'output_blocked'
  | 'moderation_unavailable'
  | 'generation_failed'
  | 'result_unavailable';

export type TaskModerationPolicy = ModerationPlan | 'off';

/**
 * Create an AI task with optional credit consumption.
 */
export async function createTask(params: {
  userId: string;
  mediaType: string;
  provider: string;
  model: string;
  prompt: string;
  costCredits?: number;
  options?: any;
  moderated?: boolean;
  moderationPolicy?: TaskModerationPolicy;
  moderationInputRequestIds?: string[];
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

  for (let attempt = 0; attempt < 3; attempt++) {
    const taskData: typeof aiTask.$inferInsert = {
      id: getUuid(),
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
      costCredits && costCredits > 0
        ? await planConsume({
            userId,
            credits: costCredits,
            scene: 'ai_task',
            description: `AI ${mediaType} generation`,
            metadata: JSON.stringify({ taskId: taskData.id }),
          })
        : undefined;
    if (plan === null) throw new Error('Insufficient credits');
    if (plan || moderated) {
      taskData.taskInfo = JSON.stringify({
        creditId: plan?.consumedCredit.id,
        moderation: moderated
          ? {
              input: moderationPolicy === 'off' ? 'disabled' : 'allow',
              policy: moderationPolicy,
              inputRequestIds: moderationInputRequestIds,
            }
          : undefined,
      });
    }

    try {
      await atomic((q) => [
        q.insert(aiTask).values(taskData),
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
  throw new Error('Insufficient credits');
}

/**
 * Update task status. Revokes credits on failure.
 */
export async function updateTask(params: {
  taskId: string;
  status: AITaskStatus;
  taskResult?: any;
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

  // Update task
  const updateData: any = { status };
  if (taskResult) {
    updateData.taskResult = JSON.stringify(taskResult);
  }

  await db()
    .update(aiTask)
    .set(updateData)
    .where(
      and(eq(aiTask.id, taskId), ne(aiTask.scene, MODERATED_AI_TASK_SCENE))
    );

  // Revoke credits on failure
  if (status === AITaskStatus.FAILED && task.taskInfo) {
    try {
      const info = JSON.parse(task.taskInfo as string);
      if (info.creditId) {
        await revoke(info.creditId);
      }
    } catch {
      // Ignore parse errors
    }
  }
}

export async function bindModeratedProviderTask(
  taskId: string,
  providerTaskId: string
) {
  if (!providerTaskId.trim() || providerTaskId.length > 191) {
    throw new Error('Invalid provider task ID');
  }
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

/** Internal persistence step. Call only with a verdict from the server workflow. */
export async function finishModeratedTask(
  task: AITask,
  completion: (
    | { result: ApprovedTaskResult }
    | { failure: ModeratedTaskFailure }
  ) & { outputRequestIds?: string[] }
) {
  const success = 'result' in completion;
  const info = JSON.parse(task.taskInfo ?? '{}');
  const creditId = task.creditId ?? info.creditId;
  const refund = !success && creditId ? await planRevoke(creditId) : undefined;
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

/**
 * Get tasks for a user.
 */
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
