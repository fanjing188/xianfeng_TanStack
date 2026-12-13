import { createFileRoute } from '@tanstack/react-router';
import {
  submitModeratedTask,
  toTaskView,
  type ModeratedResultStorage,
} from '@/server/ai-tasks/moderation';
import { z } from 'zod';

import { getAuth } from '@/core/auth';
import { findTask } from '@/modules/ai-tasks/service';
import { beginTaskRequest, rejectTaskRequest } from '@/modules/tasks/service';
import { respData } from '@/lib/resp';
import {
  readToolJson,
  toolError,
  toolRateLimit,
} from '@/components/tools/tool-api.server';

import { mockImage } from './-mock-image.server';

const provider = 'tools_mock';
const model = 'landscape_fixture';
const costCredits = 1;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const submission = z
  .object({
    prompt: z.string().trim().min(1).max(500),
    outcome: z.enum(['success', 'failure']),
  })
  .strict();

const storage: ModeratedResultStorage = {
  async putPrivate(_key, image) {
    // This demo stores no user media. Only the immutable fixture may be published.
    if (image.mimeType !== 'image/png' || !mockImage.equals(image.bytes)) {
      throw new Error('Unexpected mock image');
    }
  },
  async getReadUrl(key) {
    const taskId = key.split('/')[1];
    return `/api/tools/ai?id=${encodeURIComponent(taskId)}&image=1`;
  },
};

async function POST({ request }: { request: Request }) {
  const limited = toolRateLimit(request, 300);
  if (limited) return limited;
  try {
    const session = await getAuth().api.getSession({
      headers: request.headers,
    });
    if (!session?.user) return toolError('sign_in_required', 401);

    const userId = session.user.id;
    const limitedUser = toolRateLimit(request, 1_000, { userId });
    if (limitedUser) return limitedUser;
    const parsed = submission.safeParse(await readToolJson(request, 4_096));
    if (!parsed.success) {
      await rejectTaskRequest(beginTaskRequest({ userId, typeKey: 'ai' }), {
        stage: 'validation',
        reason: 'invalid_input',
      }).catch(() => {});
      return toolError('invalid_input', 400);
    }

    const { prompt, outcome } = parsed.data;
    const result = await submitModeratedTask(
      {
        storage,
        // The bundled provider and its moderation are simulations. No network calls.
        moderation: {
          async review(content) {
            return [...content.texts, ...content.images].map(
              () => 'allow' as const
            );
          },
        },
      },
      {
        mediaType: 'image',
        userId,
        provider,
        model,
        prompt,
        costCredits,
        generate: async () =>
          outcome === 'failure'
            ? { status: 'failed' }
            : {
                status: 'success',
                content: {
                  texts: [],
                  images: [{ mimeType: 'image/png', bytes: mockImage }],
                },
              },
      }
    );
    if (result.code !== 'accepted') return toolError(result.code, 422);
    return respData({ taskId: result.taskId }, { ...noStore, status: 202 });
  } catch (error) {
    if (error instanceof Error && error.message === 'Insufficient credits') {
      return toolError('insufficient_credits', 402);
    }
    return toolError('task_unavailable', 500);
  }
}

async function GET({ request }: { request: Request }) {
  const { searchParams } = new URL(request.url);
  const image = searchParams.get('image') === '1';
  const resource = image ? 'image' : 'task';
  const limited = toolRateLimit(request, 150, { resource });
  if (limited) return limited;
  try {
    const session = await getAuth().api.getSession({
      headers: request.headers,
    });
    if (!session?.user) return toolError('sign_in_required', 401);
    const userId = session.user.id;
    const limitedUser = toolRateLimit(request, 150, { resource, userId });
    if (limitedUser) return limitedUser;
    const id = z.uuid().safeParse(searchParams.get('id'));
    if (!id.success) return toolError('task_not_found', 404);

    const task = await findTask(id.data, userId);
    if (!task || task.provider !== provider || task.model !== model) {
      return toolError('task_not_found', 404);
    }
    const view = await toTaskView(storage, task);
    if (!image) return respData(view, noStore);
    if (!view.result?.images.length) return toolError('task_not_found', 404);

    return new Response(new Uint8Array(mockImage), {
      headers: {
        ...noStore.headers,
        'Content-Type': 'image/png',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return toolError('task_unavailable', 500);
  }
}

export const Route = createFileRoute('/api/tools/ai')({
  server: { handlers: { POST, GET } },
});
