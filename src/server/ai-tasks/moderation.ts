import { z } from 'zod';

import {
  MODERATION_IMAGE_TYPES,
  type ModerationContent,
  type ModerationImage,
  type ModerationProvider,
} from '@/core/moderation';
import { getModerationPlan } from '@/config/moderation';
import {
  AITaskStatus,
  bindModeratedProviderTask,
  createTask,
  findTask,
  finishModeratedTask,
  getTasks,
  MODERATED_AI_TASK_SCENE,
  type AITask,
  type ModeratedTaskFailure,
  type TaskModerationPolicy,
} from '@/modules/ai-tasks/service';
import { getModerationRuntimeConfigs } from '@/modules/config/service';
import {
  reviewInput,
  reviewOutput,
  snapshotContent,
} from '@/modules/moderation/service';
import { getUuid } from '@/lib/hash';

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
}

export type TerminalGeneration =
  | { status: 'success'; content: ModerationContent }
  | { status: 'failed' };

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
    userId: string;
    mediaType: 'text' | 'image';
    provider: string;
    model: string;
    prompt: string;
    extraPrompts?: readonly string[];
    referenceImages?: readonly ModerationImage[];
    costCredits?: number;
    generate: (args: {
      taskId: string;
      content: ModerationContent;
    }) => Promise<GenerationOutcome>;
  }
): Promise<SubmitResult> {
  const content = snapshotContent({
    texts: [input.prompt, ...(input.extraPrompts ?? [])],
    images: input.referenceImages ?? [],
  });
  if (!content) return { code: 'invalid_input' };

  let moderation = deps.moderation;
  let policy: TaskModerationPolicy | undefined;
  if (!moderation) {
    const configs = await getModerationRuntimeConfigs().catch(() => undefined);
    if (!configs) return { code: 'moderation_unavailable' };
    if (configs.moderation_enabled !== 'true') {
      policy = 'off';
    } else {
      policy = getModerationPlan(configs);
      moderation = policy && moderationForPlan(configs, policy);
    }
  }

  let inputRequestIds: string[] | undefined;
  if (policy !== 'off') {
    if (!moderation) return { code: 'moderation_unavailable' };
    const review = await reviewInput(moderation, content, getUuid());
    if (review.decision === 'block') return { code: 'input_blocked' };
    if (review.pending) return { code: 'moderation_pending' };
    if (review.unsupported) return { code: 'moderation_unsupported' };
    if (review.decision !== 'allow') return { code: 'moderation_unavailable' };
    inputRequestIds = review.requestIds;
  }

  const task = await createTask({
    userId: input.userId,
    mediaType: input.mediaType,
    provider: input.provider,
    model: input.model,
    prompt: content.texts[0],
    costCredits: input.costCredits,
    moderated: true,
    moderationPolicy: policy,
    moderationInputRequestIds: inputRequestIds,
  });

  let generation: GenerationOutcome;
  try {
    generation = await input.generate({ taskId: task.id, content });
  } catch {
    generation = { status: 'failed' };
  }

  if (generation.status === 'processing') {
    const providerTaskId = generation.providerTaskId;
    if (!providerTaskId.trim() || providerTaskId.length > 191) {
      await finishModeratedTask(task, { failure: 'generation_failed' });
    } else {
      await bindModeratedProviderTask(task.id, providerTaskId);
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
    await reviewAndFinish(deps.storage, task, input.generation, moderation);
  }
}

async function reviewAndFinish(
  storage: ModeratedResultStorage,
  task: AITask,
  generation: TerminalGeneration,
  moderation: ModerationProvider | 'off' | undefined
) {
  if (generation.status === 'failed') {
    return finishModeratedTask(task, { failure: 'generation_failed' });
  }
  const content = snapshotContent(generation.content);
  if (!content)
    return finishModeratedTask(task, { failure: 'result_unavailable' });

  let outputRequestIds: string[] | undefined;
  if (moderation !== 'off') {
    if (!moderation)
      return finishModeratedTask(task, { failure: 'moderation_unavailable' });
    const review = await reviewOutput(moderation, content, task.id);
    outputRequestIds = review.requestIds;
    if (review.decision !== 'allow') {
      return finishModeratedTask(task, {
        failure:
          review.decision === 'block'
            ? 'output_blocked'
            : review.unsupported
              ? 'result_unavailable'
              : 'moderation_unavailable',
        outputRequestIds,
      });
    }
  }

  const images = [];
  try {
    for (const image of content.images) {
      const storageKey = `moderated-ai/${task.id}/${getUuid()}`;
      await storage.putPrivate(storageKey, image);
      images.push({ storageKey, mimeType: image.mimeType });
    }
  } catch {
    return finishModeratedTask(task, {
      failure: 'result_unavailable',
      outputRequestIds,
    });
  }

  await finishModeratedTask(task, {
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
  moderation: z.object({
    input: z.enum(['allow', 'disabled']),
    output: z.enum(['allow', 'disabled']).optional(),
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
    failure: z
      .enum([
        'output_blocked',
        'moderation_unavailable',
        'generation_failed',
        'result_unavailable',
      ])
      .optional(),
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
