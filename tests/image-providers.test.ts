import assert from 'node:assert/strict';
import { test } from 'node:test';

import { APIMartProvider } from '../src/core/ai/apimart';
import { KieProvider } from '../src/core/ai/kie';
import { AIMediaType, AITaskStatus } from '../src/core/ai/types';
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
