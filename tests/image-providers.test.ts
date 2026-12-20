import assert from 'node:assert/strict';
import { test } from 'node:test';

import { APIMartProvider } from '../src/core/ai/apimart';
import { KieProvider } from '../src/core/ai/kie';
import {
  AIMediaType,
  AITaskStatus,
  SubmissionUnknownError,
} from '../src/core/ai/types';
import { isSecretConfigKey } from '../src/modules/config/service';
import { getTestSpec, runTest } from '../src/modules/config/settings-test';
import { getImageGenerationProvider } from '../src/server/ai-tasks/image-providers.server';

const imageUrl = 'https://example.test/image.png';
const taskId = 'task-123';
const params = { mediaType: AIMediaType.IMAGE, prompt: 'A red cube' };

type FetchOptions = Pick<RequestInit, 'method' | 'headers' | 'redirect'> & {
  body?: string;
};

test('APIMart submits and queries an asynchronous image task', async (t) => {
  const tasks = [
    { status: 'pending', expected: AITaskStatus.PENDING },
    { status: 'processing', expected: AITaskStatus.PROCESSING },
    { status: 'completed', expected: AITaskStatus.SUCCESS },
    { status: 'failed', expected: AITaskStatus.FAILED },
    { status: 'cancelled', expected: AITaskStatus.CANCELED },
  ];
  t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: FetchOptions) => {
      assert.equal(
        new Headers(init.headers).get('Authorization'),
        'Bearer fixture'
      );
      if (init.method === 'POST') {
        assert.equal(url, 'https://api.apimart.ai/v1/images/generations');
        assert.deepEqual(JSON.parse(init.body ?? ''), {
          model: 'gpt-image-2',
          prompt: params.prompt,
          size: '1:1',
        });
        return Response.json({ code: 200, data: [{ task_id: taskId }] });
      }
      assert.equal(url, `https://api.apimart.ai/v1/tasks/${taskId}`);
      const status = tasks.shift()?.status;
      const result =
        status === 'completed' ? { images: [{ url: [imageUrl] }] } : null;
      return Response.json({ code: 200, data: { id: taskId, status, result } });
    }
  );

  const provider = new APIMartProvider({ apiKey: 'fixture' });
  const submitted = await provider.generate({
    params: { ...params, model: 'gpt-image-2', options: { size: '1:1' } },
  });
  assert.equal(submitted.taskId, taskId);
  assert.equal(submitted.taskStatus, AITaskStatus.PENDING);
  for (const { expected } of [...tasks]) {
    const result = await provider.query({ taskId });
    assert.equal(result.taskStatus, expected);
    if (expected === AITaskStatus.SUCCESS) {
      assert.deepEqual(result.taskInfo?.images, [{ imageUrl }]);
    }
  }
});

test('Kie submits and queries a Market image task', async (t) => {
  const states = ['queuing', 'generating', 'success', 'fail'];
  t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: FetchOptions) => {
      assert.equal(
        new Headers(init.headers).get('Authorization'),
        'Bearer fixture'
      );
      if (init.method === 'POST') {
        assert.equal(url, 'https://api.kie.ai/api/v1/jobs/createTask');
        assert.deepEqual(JSON.parse(init.body ?? ''), {
          model: 'grok-imagine/text-to-image',
          input: { prompt: params.prompt },
        });
        return Response.json({ code: 200, data: { taskId } });
      }
      assert.equal(
        url,
        `https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${taskId}`
      );
      const state = states.shift();
      return Response.json({
        code: 200,
        data: {
          taskId,
          state,
          createTime: 0,
          resultJson:
            state === 'success'
              ? JSON.stringify({ resultUrls: [imageUrl] })
              : '',
        },
      });
    }
  );

  const provider = new KieProvider({ apiKey: 'fixture' });
  const submitted = await provider.generate({
    params: { ...params, model: 'grok-imagine/text-to-image' },
  });
  assert.equal(submitted.taskId, taskId);
  assert.equal(submitted.taskStatus, AITaskStatus.PENDING);
  for (const expected of [
    AITaskStatus.PENDING,
    AITaskStatus.PROCESSING,
    AITaskStatus.SUCCESS,
    AITaskStatus.FAILED,
  ]) {
    const result = await provider.query({
      taskId,
      mediaType: AIMediaType.IMAGE,
    });
    assert.equal(result.taskStatus, expected);
    if (expected === AITaskStatus.SUCCESS) {
      assert.equal(result.taskInfo?.images?.[0].imageUrl, imageUrl);
    }
  }
});

test('image adapters reject malformed supplier responses', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ code: 200, data: {} })
  );

  const apimart = new APIMartProvider({ apiKey: 'fixture' });
  const kie = new KieProvider({ apiKey: 'fixture' });
  await assert.rejects(
    apimart.generate({ params: { ...params, model: 'gpt-image-2' } }),
    /invalid image task/
  );
  await assert.rejects(apimart.query({ taskId }), /invalid task status/);
  await assert.rejects(
    kie.generate({
      params: { ...params, model: 'grok-imagine/text-to-image' },
    }),
    /taskId/
  );
  await assert.rejects(
    kie.query({ taskId, mediaType: AIMediaType.IMAGE }),
    /query failed/
  );
});

test('connection tests are read-only and distinguish invalid credentials', async (t) => {
  const routes = new Map<string, object>([
    ['https://api.apimart.ai/v1/balance', { success: true }],
    ['https://api.kie.ai/api/v1/chat/credit', { code: 200, data: 0 }],
  ]);
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: FetchOptions) => {
      assert.equal(init.method ?? 'GET', 'GET');
      assert.equal(init.redirect, 'error');
      const body = routes.get(url);
      assert.ok(body, `Unexpected request: ${url}`);
      if (new Headers(init.headers).get('Authorization') !== 'Bearer fixture') {
        return url.includes('kie.ai')
          ? Response.json({ code: 401 })
          : new Response(null, { status: 401 });
      }
      return Response.json(body);
    }
  );

  for (const provider of ['apimart', 'kie'] as const) {
    const name = `${provider}_api_key`;
    assert.ok(isSecretConfigKey(name));
    assert.deepEqual(getTestSpec(provider)?.fields, []);
    assert.deepEqual(await runTest(provider, {}, {}), {
      success: false,
      message: `Missing config: ${name}`,
    });
    assert.equal(
      (await runTest(provider, {}, { [name]: 'fixture' })).success,
      true
    );
    assert.equal(
      (await runTest(provider, {}, { [name]: 'wrong' })).success,
      false
    );
  }
  assert.equal(fetch.mock.callCount(), 4);
});

test('server provider lookup requires the generation credential for each channel', async () => {
  for (const provider of ['apimart', 'kie'] as const) {
    await assert.rejects(
      getImageGenerationProvider(provider),
      new RegExp(`Missing config: ${provider}_api_key`)
    );
  }
});

test('APIMart separates a lost submission receipt from a definite rejection', async (t) => {
  const provider = new APIMartProvider({ apiKey: 'fixture' });
  const submit = () =>
    provider.generate({ params: { ...params, model: 'gpt-image-2' } });
  const fetchMock = t.mock.method(
    globalThis,
    'fetch',
    async (): Promise<Response> => {
      throw new Error('connection interrupted');
    }
  );
  await assert.rejects(submit, SubmissionUnknownError);
  fetchMock.mock.mockImplementation(
    async () => new Response(null, { status: 503 })
  );
  await assert.rejects(submit, SubmissionUnknownError);
  fetchMock.mock.mockImplementation(
    async () => new Response(null, { status: 400 })
  );
  await assert.rejects(
    submit,
    (error) =>
      error instanceof Error &&
      !(error instanceof SubmissionUnknownError) &&
      error.message.includes('HTTP 400')
  );
  assert.equal(fetchMock.mock.callCount(), 3);
});

test('APIMart allows a slow submission receipt but never resubmits a timed out POST', async (t) => {
  const timeouts: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    timeouts.push(ms);
    return new AbortController().signal;
  });
  let posts = 0;
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') {
        posts++;
        throw new DOMException('no receipt', 'TimeoutError');
      }
      return Response.json({ success: true });
    }
  );
  const provider = new APIMartProvider({ apiKey: 'fixture' });
  await assert.rejects(
    provider.generate({ params: { ...params, model: 'nano-banana-2' } }),
    (error) =>
      error instanceof SubmissionUnknownError &&
      error.reason === 'receipt_timeout'
  );
  assert.equal(await provider.checkConnection(), true);
  assert.equal(posts, 1);
  assert.deepEqual(timeouts, [120000, 15000]);
});

test('a corrupted or unusable APIMart receipt is never a confirmed failure', async (t) => {
  const provider = new APIMartProvider({ apiKey: 'fixture' });
  const submit = () =>
    provider.generate({ params: { ...params, model: 'test' } });
  const replies = [
    new Response(null, { status: 408 }),
    new Response('bad json'),
    ...['', 'a'.repeat(192), 'x?y', 'https://example.org/receipt', 'x\ny'].map(
      (task_id) => Response.json({ code: 200, data: [{ task_id }] })
    ),
  ];
  const count = replies.length;
  const request = t.mock.method(
    globalThis,
    'fetch',
    async () => replies.shift()!
  );
  for (let i = 0; i < count; i++)
    await assert.rejects(submit, SubmissionUnknownError);
  assert.equal(request.mock.callCount(), count);
});

test('APIMart sanitizes definite rejections and keeps an ambiguous response pending', async (t) => {
  const { ProviderRejection } =
    await import('../src/core/ai/provider-diagnostics');
  const provider = new APIMartProvider({ apiKey: 'fixture' });
  const replies = [
    Response.json({
      code: 400,
      message: 'content_policy_violation PRIVATE_SENTINEL',
    }),
    Response.json(
      { error: { code: 'PRIVATE_SENTINEL', message: 'Invalid dimension' } },
      { status: 422 }
    ),
    Response.json({ message: 'safety policy violation' }, { status: 503 }),
  ];
  t.mock.method(globalThis, 'fetch', async () => replies.shift()!);
  const submit = () =>
    provider.generate({ params: { ...params, model: 'test' } });
  await assert.rejects(
    submit,
    (e) =>
      e instanceof ProviderRejection &&
      e.diagnostics.httpStatus === 200 &&
      e.diagnostics.providerCode === '400' &&
      e.diagnostics.reason === 'content_policy' &&
      !JSON.stringify(e).includes('PRIVATE_SENTINEL')
  );
  await assert.rejects(
    submit,
    (e) =>
      e instanceof ProviderRejection &&
      e.diagnostics.reason === 'invalid_parameters' &&
      !JSON.stringify(e).includes('PRIVATE_SENTINEL')
  );
  await assert.rejects(
    submit,
    (e) => e instanceof SubmissionUnknownError && e.httpStatus === 503
  );
});

test('APIMart matches explicit safety errors without classifying review outages as blocks', async (t) => {
  const { ProviderRejection } =
    await import('../src/core/ai/provider-diagnostics');
  const provider = new APIMartProvider({ apiKey: 'fixture' });
  const replies = [
    Response.json({ error: { code: 'safety_policy_violation' } }),
    Response.json({
      code: 200,
      data: {
        id: taskId,
        status: 'failed',
        error: { message: 'content filter unavailable PRIVATE_SENTINEL' },
      },
    }),
  ];
  t.mock.method(globalThis, 'fetch', async () => replies.shift()!);
  await assert.rejects(
    provider.generate({ params: { ...params, model: 'test' } }),
    (e) =>
      e instanceof ProviderRejection &&
      e.diagnostics.reason === 'content_policy'
  );
  const failed = await provider.query({ taskId });
  assert.equal(failed.taskInfo?.diagnostics?.reason, 'provider_error');
  assert.doesNotMatch(JSON.stringify(failed), /PRIVATE_SENTINEL/);
});
