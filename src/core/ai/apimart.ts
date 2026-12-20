import { z } from 'zod';

import { validProviderTaskId } from '@/config/tasks';

import { providerDiagnostics, ProviderRejection } from './provider-diagnostics';
import {
  AIMediaType,
  AITaskStatus,
  SubmissionUnknownError,
  type AIGenerateParams,
  type AIProvider,
  type AITaskResult,
} from './types';

const baseUrl = 'https://api.apimart.ai/v1';

// Image POST includes the reference images. Keep polling and connection checks short.
export const APIMART_SUBMIT_TIMEOUT_MS = 120_000;
const readTimeoutMs = 15_000;
const taskStatuses = {
  submitted: AITaskStatus.PENDING,
  pending: AITaskStatus.PENDING,
  processing: AITaskStatus.PROCESSING,
  completed: AITaskStatus.SUCCESS,
  failed: AITaskStatus.FAILED,
  cancelled: AITaskStatus.CANCELED,
} as const;

const submissionSchema = z.object({
  code: z.literal(200),
  data: z.tuple([
    z.object({ task_id: z.string().trim().refine(validProviderTaskId) }),
  ]),
});

const taskSchema = z.object({
  code: z.literal(200),
  data: z.object({
    id: z.string(),
    status: z.custom<keyof typeof taskStatuses>(
      (value) => typeof value === 'string' && Object.hasOwn(taskStatuses, value)
    ),
    result: z
      .object({
        images: z
          .array(z.object({ url: z.array(z.url({ protocol: /^https$/ })) }))
          .optional(),
      })
      .nullish(),
    error: z.unknown().optional(),
    reason: z.unknown().optional(),
    message: z.unknown().optional(),
  }),
});

export class APIMartProvider implements AIProvider {
  readonly name = 'apimart';

  constructor(public configs: { apiKey: string }) {}

  async checkConnection(): Promise<boolean> {
    const { body: response } = await this.request('/balance');
    return z.object({ success: z.literal(true) }).safeParse(response).success;
  }

  async generate({
    params,
  }: {
    params: AIGenerateParams;
  }): Promise<AITaskResult> {
    if (params.mediaType !== AIMediaType.IMAGE) {
      throw new Error('APIMart only supports image generation in this adapter');
    }
    if (!params.model?.trim() || !params.prompt.trim()) {
      throw new Error('APIMart image generation requires a model and prompt');
    }

    const { body: response, httpStatus } = await this.request(
      '/images/generations',
      {
        method: 'POST',
        body: JSON.stringify({
          ...params.options,
          model: params.model,
          prompt: params.prompt,
        }),
      }
    );
    const submission = submissionSchema.safeParse(response);
    if (!submission.success) {
      const rejection = z
        .object({
          code: z
            .union([z.number(), z.string().regex(/^4\d{2}$/)])
            .pipe(z.coerce.number<string | number>().int().min(400).max(499)),
          data: z.null().optional(),
        })
        .safeParse(response);
      const diagnostics = providerDiagnostics(httpStatus, 'rejected', response);
      const explicitError = z
        .object({
          code: z.undefined().optional(),
          error: z.union([z.string(), z.record(z.string(), z.unknown())]),
          data: z.null().optional(),
        })
        .safeParse(response);
      if (
        (rejection.success && rejection.data.code !== 408) ||
        (explicitError.success && diagnostics.reason === 'content_policy')
      )
        throw new ProviderRejection(diagnostics);
      throw new SubmissionUnknownError(
        'APIMart returned an invalid image task',
        'receipt_invalid',
        httpStatus
      );
    }

    return {
      taskId: submission.data.data[0].task_id,
      taskStatus: AITaskStatus.PENDING,
      taskResult: response,
    };
  }

  async query({ taskId }: { taskId: string }): Promise<AITaskResult> {
    if (!validProviderTaskId(taskId))
      throw new Error('APIMart task ID is required');

    const { body: response, httpStatus } = await this.request(
      `/tasks/${encodeURIComponent(taskId)}`
    );
    const task = taskSchema.safeParse(response);
    if (!task.success || task.data.data.id !== taskId) {
      throw new Error('APIMart returned an invalid task status');
    }

    const { status, result } = task.data.data;
    const images = result?.images?.flatMap(({ url }) =>
      url.map((imageUrl) => ({ imageUrl }))
    );
    if (status === 'completed' && !images?.length) {
      throw new Error('APIMart completed the task without images');
    }

    const diagnostics =
      status === 'failed' || status === 'cancelled'
        ? providerDiagnostics(httpStatus, status, task.data.data)
        : undefined;
    return {
      taskId,
      taskStatus: taskStatuses[status],
      taskInfo: {
        status,
        images,
        errorCode: diagnostics?.providerCode,
        diagnostics,
      },
      taskResult: diagnostics ? undefined : response,
    };
  }

  private async request(
    path: string,
    init?: RequestInit
  ): Promise<{ body: unknown; httpStatus: number }> {
    const apiKey = this.configs.apiKey.trim();
    if (!apiKey) throw new Error('Missing config: apimart_api_key');

    const submitting = init?.method === 'POST';

    const signal = AbortSignal.timeout(
      submitting ? APIMART_SUBMIT_TIMEOUT_MS : readTimeoutMs
    );
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      redirect: 'error',
      signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      },
    }).catch((error) => {
      if (submitting)
        throw new SubmissionUnknownError(
          'APIMart submission receipt unavailable',
          signal.aborted || error?.name === 'TimeoutError'
            ? 'receipt_timeout'
            : 'receipt_transport'
        );
      throw error;
    });
    if (!response.ok) {
      const message = `APIMart request failed (HTTP ${response.status})`;
      if (submitting && (response.status === 408 || response.status >= 500))
        throw new SubmissionUnknownError(
          message,
          'receipt_http',
          response.status
        );
      if (submitting)
        throw new ProviderRejection(
          providerDiagnostics(
            response.status,
            'rejected',
            await response.json().catch(() => null)
          )
        );
      throw new Error(message);
    }
    const body: unknown = await response.json().catch((error) => {
      if (submitting)
        throw new SubmissionUnknownError(
          'APIMart submission receipt unreadable',
          signal.aborted ? 'receipt_timeout' : 'receipt_invalid',
          response.status
        );
      throw error;
    });
    return { body, httpStatus: response.status };
  }
}
