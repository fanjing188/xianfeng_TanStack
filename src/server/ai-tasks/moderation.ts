import {
  admit,
  rejectReservation,
  type GuestAttempt,
} from '@/server/guest/activity';
import { toolTaskEntry } from '@/server/task-entry';
import { z } from 'zod';

import {
  ProviderRejection,
  type ProviderDiagnostics,
} from '@/core/ai/provider-diagnostics';
import { SubmissionUnknownError } from '@/core/ai/types';
import {
  MODERATION_IMAGE_TYPES,
  type ModerationContent,
  type ModerationImage,
  type ModerationProvider,
} from '@/core/moderation';
import { getModerationPlan } from '@/config/moderation';
import { taskCode, validProviderTaskId } from '@/config/tasks';
import {
  AITaskStatus,
  bindModeratedProviderTask,
  createTask,
  findTask,
  finishModeratedTask,
  getTasks,
  MODERATED_AI_TASK_SCENE,
  moderatedTaskFailures,
  needsCostReview,
  planTaskCharge,
  reviewFailures,
  type AITask,
  type ModeratedTaskFailure,
  type TaskModerationPolicy,
} from '@/modules/ai-tasks/service';
import { getModerationRuntimeConfigs } from '@/modules/config/service';
import { planRevoke } from '@/modules/credits/service';
import {
  reviewInput,
  reviewOutput,
  snapshotContent,
} from '@/modules/moderation/service';
import {
  beginTaskRequest,
  rejectTaskRequest,
  transitionTask,
} from '@/modules/tasks/service';
import { getUuid } from '@/lib/hash';
import type { TaskEntry } from '@/lib/task-entry';

import { moderationForPlan } from './moderation-settings';

export interface ModeratedResultStorage {
  /** Store the supplied bytes privately at this unique, immutable key. */
  putPrivate(key: string, image: ModerationImage): Promise<void>;
  /** Issue a short-lived URL for an approved image. */
  getReadUrl(key: string): Promise<string>;
}

export interface ModeratedTaskDependencies {
  /** Optional server-side adapter for callers that manage their own configuration. */
  moderation?: ModerationProvider;
  storage: ModeratedResultStorage;
  /** Server-owned registration. Never take this from request options. */
  polling?: { key: string; provider: string; watch: (id: string) => void };
}

// Optional trusted final cost, in USD cents, including review. No client input.
export type TerminalGeneration = { actualCost?: number } & (
  | { status: 'success'; content: ModerationContent }
  | { status: 'failed'; diagnostics?: ProviderDiagnostics }
);

export { SubmissionUnknownError };
export type GenerationOutcome =
  | TerminalGeneration
  | { status: 'processing'; providerTaskId: string };

type SubmitResult =
  | { code: 'accepted'; taskId: string }
  | {
      code:
        | 'invalid_input'
        | 'input_blocked'
        | 'moderation_unavailable'
        | 'moderation_pending'
        | 'moderation_unsupported';
    };

export async function submitModeratedTask(
  deps: ModeratedTaskDependencies,
  input: {
    guest?: GuestAttempt;
    userId: string;
    mediaType: 'text' | 'image';
    provider: string;
    model: string;
    prompt: string;
    typeKey?: string;
    options?: unknown;
    source?: string;
    entry?: Pick<TaskEntry, 'tool' | 'page'>;
    businessId?: string;
    requestId?: string;
    extraPrompts?: readonly string[];
    referenceImages?: readonly ModerationImage[];
    costCredits?: number;
    generate: (args: {
      taskId: string;
      content: ModerationContent;
    }) => Promise<GenerationOutcome>;
  }
): Promise<SubmitResult> {
  const { polling } = deps;
  if (
    polling &&
    (!taskCode.test(polling.key) || polling.provider !== input.provider)
  )
    throw new Error('Invalid polling registration');
  const request = beginTaskRequest({
    typeKey: input.typeKey ?? 'ai',
    userId: input.userId,
    requestId: input.requestId,
  });
  let reservationId: string | undefined;
  let reviewCost = 0;
  let reviewLimit = 0;
  let reservedCreditId: string | undefined;
  let entry: TaskEntry | undefined = input.entry && {
    tool: input.entry.tool,
    page: input.entry.page,
  };
  async function release() {
    if (!reservationId) return;
    const refund = reservedCreditId
      ? await planRevoke(reservedCreditId, {
          id: reservationId,
          userId: input.userId,
          costCredits: input.costCredits!,
        })
      : undefined;
    if (reservedCreditId && !refund) throw Error('Missing reserved credit');
    await rejectReservation(reservationId, reviewCost, refund?.steps);
  }
  async function reject(
    code: Exclude<SubmitResult['code'], 'accepted'>,
    reason: string = code
  ): Promise<SubmitResult> {
    await release();
    await rejectTaskRequest(request, {
      stage: code === 'invalid_input' ? 'validation' : 'input_review',
      reason,
    }).catch(() => {});
    return { code };
  }
  const content = snapshotContent({
    texts: [input.prompt, ...(input.extraPrompts ?? [])],
    images: input.referenceImages ?? [],
  });
  if (!content) return reject('invalid_input');

  if (input.guest) {
    if (
      input.guest.visitor.owner !== input.userId ||
      (entry && entry.tool !== input.guest.offer.tool) ||
      input.model !== input.guest.offer.model ||
      (input.guest.paid &&
        !(Number.isSafeInteger(input.costCredits) && input.costCredits! > 0))
    )
      throw Error('Invalid guest offer');
    reservationId = getUuid();
    const charge = input.guest.paid
      ? await planTaskCharge(request, {
          userId: input.userId,
          credits: input.costCredits!,
          scene: 'ai_task',
          description: 'AI ' + input.mediaType + ' generation',
          metadata: JSON.stringify({ taskId: reservationId }),
        })
      : undefined;
    if (charge === null) {
      await rejectTaskRequest(request, {
        stage: 'credits',
        reason: 'insufficient_credits',
      }).catch(() => {});
      throw Error('Insufficient credits');
    }
    try {
      const admitted = await admit(reservationId, input.guest, charge?.steps);
      reviewLimit = admitted.reviewLimit;
      reservedCreditId = charge?.consumedCredit.id;
      entry = {
        ...(entry ??
          toolTaskEntry(input.guest.request, input.guest.offer.tool)),
        guest: input.guest.paid ? 'paid' : 'trial',
        campaign: admitted.campaign,
      };
    } catch (e) {
      await rejectTaskRequest(request, {
        stage: 'validation',
        reason: 'guest_limit',
      }).catch(() => {});
      throw e;
    }
  }
  let moderation = deps.moderation;
  let policy: TaskModerationPolicy | undefined;
  if (!moderation) {
    const configs = await getModerationRuntimeConfigs().catch(() => undefined);
    if (!configs) return reject('moderation_unavailable');
    if (configs.moderation_enabled !== 'true') {
      policy = 'off';
    } else {
      policy = getModerationPlan(configs);
      moderation = policy && moderationForPlan(configs, policy);
    }
  }

  let inputRequestIds: string[] | undefined;
  if (policy !== 'off') {
    if (!moderation) return reject('moderation_unavailable');
    const review = await reviewInput(moderation, content, getUuid(), () => {
      reviewCost = reviewLimit;
    });
    if (review.decision === 'block')
      return reject(
        'input_blocked',
        review.blockedPart
          ? 'input_' + review.blockedPart + '_blocked'
          : 'input_blocked'
      );
    if (review.pending) return reject('moderation_pending');
    if (review.unsupported) return reject('moderation_unsupported');
    if (review.decision !== 'allow') return reject('moderation_unavailable');
    inputRequestIds = review.requestIds;
  }

  const task = await createTask({
    reservationId,
    reservedCreditId,
    request,
    options: input.options,
    source: input.source ?? (entry ? 'tool' : undefined),
    entry,
    businessId: input.businessId,
    userId: input.userId,
    mediaType: input.mediaType,
    provider: input.provider,
    model: input.model,
    prompt: content.texts[0],
    costCredits: input.guest && !input.guest.paid ? 0 : input.costCredits,
    moderated: true,
    pollingKey: polling?.key,
    moderationPolicy: policy,
    moderationInputRequestIds: inputRequestIds,
  }).catch(async (e) => {
    // An uncertain read after a successful insert must never refund a live task.
    if (!reservationId || !(await findTask(reservationId))) await release();
    throw e;
  });

  let generation: GenerationOutcome;
  const submittedAt = Date.now();
  try {
    generation = await input.generate({ taskId: task.id, content });
    if (
      generation.status === 'processing' &&
      !validProviderTaskId(generation.providerTaskId)
    ) {
      throw new SubmissionUnknownError(
        'Invalid submission receipt',
        'receipt_invalid'
      );
    }
  } catch (error) {
    if (!(error instanceof SubmissionUnknownError)) {
      const diagnostics =
        error instanceof ProviderRejection ? error.diagnostics : undefined;
      const blocked = diagnostics?.reason === 'content_policy';
      await finishModeratedTask(task, {
        failure: blocked
          ? 'provider_submission_blocked'
          : diagnostics
            ? 'provider_rejected'
            : 'generation_failed',
        stage: 'submission',
        diagnostics,
        review: blocked ? 'block' : undefined,
      });
      return { code: 'accepted', taskId: task.id };
    }
    await transitionTask(task.id, {
      status: 'waiting',
      stage: 'submission',
      kind: 'submission_unknown',
      anomaly: 'submission_unknown',
      detail: {
        durationMs: Date.now() - submittedAt,
        errorCode: error.reason,
        httpStatus: error.httpStatus,
        providerStatus: 'unknown',
      },
    });
    return { code: 'accepted', taskId: task.id };
  }

  if (generation.status === 'processing') {
    await bindModeratedProviderTask(
      task,
      generation.providerTaskId,
      Date.now() - submittedAt
    );
    // The receipt is durable. A broken scheduler must not turn it into a failed submission.
    try {
      polling?.watch(task.id);
    } catch {
      console.error('AI task polling registration failed');
    }
  } else {
    await reviewAndFinish(
      deps.storage,
      task,
      generation,
      policy === 'off' ? 'off' : moderation
    );
  }

  return { code: 'accepted', taskId: task.id };
}

/** Call after identifying the provider job from an authenticated callback or a trusted poll. */
export async function settleModeratedTask(
  deps: ModeratedTaskDependencies,
  input: {
    taskId: string;
    provider: string;
    providerTaskId: string;
    generation: TerminalGeneration;
    source?: 'callback' | 'poll';
    diagnostics?: {
      httpStatus?: number;
      durationMs?: number;
      attempt?: number;
      providerCode?: string;
      providerStatus?: string;
    };
  }
) {
  const task = await findTask(input.taskId);
  if (
    !task ||
    task.deletedAt ||
    task.scene !== MODERATED_AI_TASK_SCENE ||
    task.provider !== input.provider ||
    !input.providerTaskId ||
    task.taskId !== input.providerTaskId
  ) {
    throw new Error('Moderated provider job does not match the task');
  }
  if (task.status === AITaskStatus.PROCESSING) {
    const info = moderationInfoSchema.safeParse(parseStoredJson(task.taskInfo));
    if (info.success && info.data.costReview) return;
    const policy = info.success ? info.data.moderation.policy : undefined;
    let moderation: ModerationProvider | 'off' | undefined;
    if (policy === 'off') {
      moderation = 'off';
    } else if (policy && input.generation.status === 'success') {
      const configs = await getModerationRuntimeConfigs().catch(
        () => undefined
      );
      moderation = configs && moderationForPlan(configs, policy);
    } else if (info.success && !policy) {
      moderation = deps.moderation;
    }
    await trace(
      task.id,
      input.source ?? 'callback',
      input.source === 'poll' ? 'poll' : 'callback_received',
      input.diagnostics
    );
    await reviewAndFinish(deps.storage, task, input.generation, moderation);
  }
}

async function trace(
  id: string,
  stage: string,
  kind: string,
  detail?: unknown
) {
  await transitionTask(id, { status: 'processing', stage, kind, detail }).catch(
    () => {}
  );
}
async function reviewAndFinish(
  storage: ModeratedResultStorage,
  task: AITask,
  generation: TerminalGeneration,
  moderation: ModerationProvider | 'off' | undefined
) {
  if (await needsCostReview(task, generation.actualCost)) return;
  if (generation.status === 'failed') {
    const blocked = generation.diagnostics?.reason === 'content_policy';
    return finishModeratedTask(task, {
      actualCost: generation.actualCost,
      stage: 'generation',
      diagnostics: generation.diagnostics,
      review: blocked ? 'block' : undefined,
      failure: blocked ? 'provider_generation_blocked' : 'generation_failed',
    });
  }
  await trace(task.id, 'generation', 'result_received');
  const content = snapshotContent(generation.content);
  if (!content)
    return finishModeratedTask(task, {
      actualCost: generation.actualCost,
      failure: 'result_unavailable',
      stage: 'generation',
    });

  let outputRequestIds: string[] | undefined;
  if (moderation !== 'off') {
    if (!moderation)
      return finishModeratedTask(task, {
        actualCost: generation.actualCost,
        failure: 'moderation_unavailable',
        stage: 'output_review',
        review: 'review_unavailable',
      });
    await trace(task.id, 'output_review', 'review_started');
    const reviewStart = Date.now();
    const review = await reviewOutput(moderation, content, task.id);
    outputRequestIds = review.requestIds;
    if (review.decision !== 'allow') {
      return finishModeratedTask(task, {
        actualCost: generation.actualCost,
        stage: 'output_review',
        review:
          review.decision === 'block'
            ? 'block'
            : review.pending
              ? 'review_pending'
              : review.unsupported
                ? 'review_unsupported'
                : 'review_unavailable',
        failure:
          review.decision === 'block'
            ? 'output_blocked'
            : review.unsupported
              ? 'result_unavailable'
              : 'moderation_unavailable',
        outputRequestIds,
      });
    }
    await trace(task.id, 'output_review', 'review_passed', {
      durationMs: Date.now() - reviewStart,
    });
  }

  const storeStart = Date.now();
  if (content.images.length)
    await trace(task.id, 'storage', 'storage_started', {
      count: content.images.length,
    });
  const images = [];
  try {
    for (const image of content.images) {
      const storageKey = `moderated-ai/${task.id}/${getUuid()}`;
      await storage.putPrivate(storageKey, image);
      images.push({ storageKey, mimeType: image.mimeType });
    }
  } catch {
    return finishModeratedTask(task, {
      actualCost: generation.actualCost,
      failure: 'result_unavailable',
      stage: 'storage',
      outputRequestIds,
    });
  }

  if (images.length)
    await trace(task.id, 'storage', 'storage_saved', {
      count: images.length,
      durationMs: Date.now() - storeStart,
    });
  await finishModeratedTask(task, {
    actualCost: generation.actualCost,
    result: { texts: content.texts, images },
    outputRequestIds,
  });
}

const savedResultSchema = z.object({
  texts: z.array(z.string()),
  images: z.array(
    z.object({
      storageKey: z.string(),
      mimeType: z.enum(MODERATION_IMAGE_TYPES),
    })
  ),
});

const fullProviderSchema = z.enum(['openai', 'apimart', 'seeapi']);
const moderationInfoSchema = z.object({
  costReview: z.boolean().optional(),
  moderation: z.object({
    input: z.enum(['allow', 'disabled']),
    output: z.enum(['allow', 'disabled', ...reviewFailures]).optional(),
    policy: z
      .union([
        z.literal('off'),
        z.object({ primary: fullProviderSchema }),
        z.object({
          primary: z.literal('waffo'),
          secondary: fullProviderSchema,
        }),
      ])
      .optional(),
    failure: z.enum(moderatedTaskFailures).optional(),
  }),
});

export interface ModeratedTaskView {
  taskId: string;
  status: string;
  failure?: ModeratedTaskFailure;
  result?: {
    texts: string[];
    images: { url: string; mimeType: ModerationImage['mimeType'] }[];
  };
}

function parseStoredJson(value: string | null): unknown {
  try {
    return value === null ? null : JSON.parse(value);
  } catch {
    return null;
  }
}

export async function toTaskView(
  storage: Pick<ModeratedResultStorage, 'getReadUrl'>,
  task: AITask
): Promise<ModeratedTaskView> {
  const view = { taskId: task.id, status: task.status };
  if (task.scene !== MODERATED_AI_TASK_SCENE) return view;

  const info = moderationInfoSchema.safeParse(parseStoredJson(task.taskInfo));
  if (!info.success) return view;
  if (task.status === AITaskStatus.FAILED && info.data.moderation.failure) {
    return { ...view, failure: info.data.moderation.failure };
  }
  if (
    task.status !== AITaskStatus.SUCCESS ||
    (!(
      info.data.moderation.input === 'allow' &&
      info.data.moderation.output === 'allow'
    ) &&
      !(
        info.data.moderation.policy === 'off' &&
        info.data.moderation.input === 'disabled' &&
        info.data.moderation.output === 'disabled'
      ))
  ) {
    return view;
  }

  const result = savedResultSchema.safeParse(parseStoredJson(task.taskResult));
  if (
    !result.success ||
    result.data.images.some(
      (image) => !image.storageKey.startsWith(`moderated-ai/${task.id}/`)
    )
  ) {
    return view;
  }

  return {
    ...view,
    result: {
      texts: result.data.texts,
      images: await Promise.all(
        result.data.images.map(async (image) => ({
          url: await storage.getReadUrl(image.storageKey),
          mimeType: image.mimeType,
        }))
      ),
    },
  };
}

/** The user ID comes from the authenticated session, never request data. */
export async function getModeratedTaskForUser(
  storage: Pick<ModeratedResultStorage, 'getReadUrl'>,
  userId: string,
  taskId: string
) {
  const task = await findTask(taskId, userId);
  return task ? toTaskView(storage, task) : undefined;
}

export async function getModeratedTasksForUser(
  storage: Pick<ModeratedResultStorage, 'getReadUrl'>,
  params: Parameters<typeof getTasks>[0]
) {
  const tasks = await getTasks(params);
  return Promise.all(tasks.map((task) => toTaskView(storage, task)));
}
