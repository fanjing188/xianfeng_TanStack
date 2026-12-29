import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { defineTaskType, taskTypes, type TaskType } from '../src/config/tasks';
import {
  groupTimeline,
  stepOutcome,
  type StepOutcome,
} from '../src/lib/task-timeline';

const dir = await mkdtemp(join(tmpdir(), 'task-center-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + join(dir, 'tasks.db'),
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-task-test-not-a-credential',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=./src/config/db/schema.sqlite.ts',
    '--url=' + process.env.DATABASE_URL,
    '--force',
  ],
  { stdio: 'pipe' }
);
const { db } = await import('../src/core/db');
const schema = await import('../src/config/db/schema');
const tasks = await import('../src/modules/tasks/service');
const ai = await import('../src/modules/ai-tasks/service');
const { submitModeratedTask, SubmissionUnknownError } =
  await import('../src/server/ai-tasks/moderation');
const { createModeratedTaskPoller } =
  await import('../src/server/ai-tasks/polling');
const { getBalance, grant } = await import('../src/modules/credits/service');
const { executeAdmin, findOperation } =
  await import('../src/server/admin/execute');
const { registerPrivateTaskReader, getPrivateTaskReadUrl } =
  await import('../src/server/ai-tasks/private-preview');
const userId = 'task-admin';
await db()
  .insert(schema.user)
  .values({ id: userId, email: 'test@example.test', name: 'Test' });
after(async () => {
  db().$client.close();
  await rm(dir, { recursive: true, force: true });
});
const type = defineTaskType({
  key: 'isolated',
  category: 'test',
  name: 'Test',
  parameterFields: ['size'],
  stages: ['render'],
});
(taskTypes as TaskType[]).push(type);
const admin = async (
  name: string,
  input: Record<string, unknown>,
  permissions = ['*'],
  tokenId?: string
) => {
  const response = await executeAdmin(findOperation(name), input, {
    userId,
    permissions,
    tokenId,
  });
  const body = await response.json();
  assert.equal(response.status, 200, body.message);
  return body.data;
};
test('task titles distinguish the output and the run without replacing registered product names', async () => {
  const { taskTitle, taskTypeLabel } = await import('../src/lib/task-labels');
  const { getLocale, overwriteGetLocale } =
    await import('../src/paraglide/runtime.js');
  const first = 'item-a1234567';
  assert.equal(taskTitle(first, 'ai', 'image'), 'Image generation · #a1234567');
  assert.equal(taskTitle(first, type.key, 'image'), 'Test · #a1234567');
  assert.notEqual(
    taskTitle(first, 'ai', 'image'),
    taskTitle('item-b1234567', 'ai', 'image')
  );
  overwriteGetLocale(() => 'zh');
  try {
    assert.equal(taskTypeLabel('ai'), '生成任务');
    assert.equal(taskTypeLabel('ai', 'text'), '文本生成');
    assert.equal(taskTypeLabel('ai', 'speech'), '语音合成');
    assert.equal(taskTypeLabel('ai', 'video'), '视频生成');
    assert.equal(taskTypeLabel('ai', 'music'), '音乐生成');
    assert.equal(taskTypeLabel('ai', 'audio'), '音频生成');
    assert.equal(taskTitle(first, 'ai', 'image'), '图片生成 · #a1234567');
    assert.equal(taskTypeLabel('traffic_google_sync'), 'Google 流量同步');
  } finally {
    overwriteGetLocale(getLocale);
  }
});

test('timeline separates the outcome of a step from the run status', () => {
  const cases: [
    string,
    string,
    Record<string, string | number>,
    StepOutcome,
  ][] = [
    ['created', 'pending', {}, 'passed'],
    ['received', 'accepted', {}, 'passed'],
    ['input_review', 'accepted', { review: 'allow' }, 'passed'],
    ['input_review', 'accepted', { review: 'disabled' }, 'skipped'],
    ['input_review', 'accepted', {}, 'recorded'],
    ['charged', 'accepted', {}, 'passed'],
    ['provider_accepted', 'waiting', {}, 'passed'],
    [
      'submission_unknown',
      'waiting',
      { httpStatus: 503, errorCode: 'receipt_http' },
      'unconfirmed',
    ],
    ['cost_review', 'waiting', {}, 'unconfirmed'],
    ['callback_received', 'processing', {}, 'passed'],
    ['result_received', 'processing', {}, 'passed'],
    ['review_started', 'processing', {}, 'started'],
    ['review_passed', 'processing', {}, 'passed'],
    ['storage_started', 'processing', {}, 'started'],
    ['storage_saved', 'processing', {}, 'passed'],
    ['delivered', 'success', {}, 'passed'],
    [
      'poll_error',
      'waiting',
      { providerStatus: 'unknown', httpStatus: 502 },
      'failed',
    ],
    ['failed', 'failed', { review: 'review_pending' }, 'failed'],
    ['failed', 'failed', { review: 'block' }, 'failed'],
    [
      'poll',
      'processing',
      { httpStatus: 200, providerStatus: 'processing' },
      'processing',
    ],
    ['poll', 'waiting', { httpStatus: 500 }, 'failed'],
    ['poll', 'processing', { providerStatus: 'unknown' }, 'unconfirmed'],
    ['progress', 'processing', { progress: 100 }, 'processing'],
    ['custom_event', 'processing', {}, 'recorded'],
    ['custom_event', 'processing', { errorCode: 'bad_input' }, 'failed'],
    ['custom_event', 'processing', { httpStatus: 502 }, 'failed'],
    ['custom_event', 'canceled', {}, 'canceled'],
    ['custom_event', 'failed', {}, 'failed'],
  ];
  for (const [kind, status, detail, expected] of cases)
    assert.equal(
      stepOutcome({ kind, stage: 'generation', status }, detail),
      expected,
      kind
    );
});

test('only equivalent consecutive polls collapse, without losing failures or first and last times', () => {
  const events = [
    { httpStatus: 200, attempt: 7, durationMs: 15, token: 'private' },
    { httpStatus: 200, attempt: 6, durationMs: 22 },
    { httpStatus: 503, reason: 'provider_error' },
    { httpStatus: 503, reason: 'rate_limited' },
    { httpStatus: 429, reason: 'rate_limited' },
    { httpStatus: 200, providerStatus: 'processing' },
    { httpStatus: 200, providerStatus: 'waiting' },
  ].map((detail, i) => ({
    id: 'id' + i,
    kind: 'poll',
    stage: 'poll',
    status: 'processing',
    detail,
    createdAt: new Date(7000 - i * 1000).toISOString(),
  }));
  const groups = groupTimeline(events);
  assert.deepEqual(
    groups.map((g) => [g.count, g.outcome]),
    [
      [2, 'passed'],
      [1, 'failed'],
      [1, 'failed'],
      [1, 'failed'],
      [1, 'processing'],
      [1, 'waiting'],
    ]
  );
  assert.equal(groups[0].latest.createdAt, events[0].createdAt);
  assert.equal(groups[0].firstAt, events[1].createdAt);
  assert.equal(groups[0].detail.attempt, 7);
  assert.ok(!('token' in groups[0].detail));
  assert.doesNotMatch(JSON.stringify(groups), /private/);
  const poll = { ...events[0], detail: null };
  assert.equal(
    groupTimeline([poll], { moderation: { input: 'allow' } })[0].outcome,
    'passed'
  );
  assert.notEqual(groupTimeline([poll])[0].outcome, 'passed');
  const failed = { ...poll, kind: 'failed', status: 'failed' };
  assert.equal(
    groupTimeline([failed], { errorCode: 'generation_failed' })[0].detail
      .errorCode,
    'generation_failed'
  );
  assert.equal(
    groupTimeline([failed], { errorCode: 'https://private.invalid' })[0].detail
      .errorCode,
    undefined
  );
});

test('generic lifecycle, safe fields, version guard, terminal idempotence and logs', async () => {
  assert.throws(() => defineTaskType({ ...type, parameterFields: ['apiKey'] }));
  assert.throws(() => tasks.beginTaskRequest({ typeKey: 'missing' }));
  const run = await tasks.createTaskRun({
    typeKey: type.key,
    userId,
    requestId: 'request-1',
    parameters: { size: '512x512', token: 'private', prompt: 'private' },
  });
  assert.deepEqual(JSON.parse(run.parameters!), { size: '512x512' });
  await assert.rejects(
    tasks.createTaskRun({ typeKey: type.key, userId, requestId: 'request-1' })
  );
  await assert.rejects(
    tasks.transitionTask(run.id, { stage: 'invalid_stage' })
  );
  await tasks.transitionTask(run.id, { stage: 'render', status: 'processing' });
  await assert.rejects(tasks.transitionTask(run.id, { status: 'pending' }));
  await assert.rejects(
    tasks.transitionTask(run.id, { expectedVersion: 0, progress: 20 })
  );
  await tasks.reportTaskProgress(run.id, 40);
  await assert.rejects(tasks.reportTaskProgress(run.id, 39));
  await tasks.recordTaskEvent(run.id, 'poll', {
    httpStatus: 200,
    attempt: 2,
    reason: 'https://private.invalid',
    prompt: 'private',
    token: 'private',
  });
  await Promise.all([tasks.completeTask(run.id), tasks.completeTask(run.id)]);
  await assert.rejects(tasks.failTask(run.id, 'failure'));
  const log = await admin('tasks_logs', { id: run.id });
  assert.equal(log.total, 5);
  assert.deepEqual(
    groupTimeline(log.items).map((group) => group.outcome),
    ['passed', 'passed', 'processing', 'processing', 'passed']
  );
  assert.doesNotMatch(JSON.stringify(log), /private/);
  assert.equal(
    log.items.find((e: any) => e.kind === 'poll').detail.httpStatus,
    200
  );
  const detail = await admin('tasks_get', { id: run.id });
  assert.equal(detail.progress, 100);
  assert.ok(detail.finishedAt);
  const list = await admin('tasks_list', {
    search: 'request-1',
    typeKey: type.key,
  });
  assert.equal(list.total, 1);
  assert.equal(list.items[0].status, 'success');
});
test('request rejection aggregates anonymous counts and stays outside formal totals', async () => {
  for (let i = 0; i < 2; i++)
    await tasks.rejectTaskRequest(
      tasks.beginTaskRequest({ typeKey: type.key }),
      { stage: 'validation', reason: 'invalid_input' }
    );
  const items = await admin('tasks_rejections', { reason: 'invalid_input' });
  assert.equal(items.occurrences, 2);
  assert.equal((await admin('tasks_list', { typeKey: type.key })).total, 1);
  await assert.rejects(
    admin('tasks_rejections', {}, ['admin.tasks.read']),
    /Forbidden/
  );
});
test('submitted AI tasks distinguish rejection, unknown submission and private content', async () => {
  const deps = {
    storage: {
      async putPrivate() {},
      async getReadUrl() {
        return '';
      },
    },
    moderation: {
      async review() {
        return ['allow' as const];
      },
    },
  };
  const input = {
    userId,
    mediaType: 'text' as const,
    provider: 'test',
    model: 'model',
    prompt: 'private prompt',
    options: { quality: 'high', prompt: 'private' },
  };
  await assert.rejects(
    ai.createTask({ ...input, costCredits: 2 }),
    /Insufficient/
  );
  assert.equal(
    (await admin('tasks_rejections', { reason: 'insufficient_credits' })).total,
    1
  );
  const unknown = await submitModeratedTask(deps, {
    ...input,
    generate: async () => {
      throw new SubmissionUnknownError();
    },
  });
  assert.equal(unknown.code, 'accepted');
  assert.equal(
    (await tasks.findTaskRun(unknown.taskId))?.anomaly,
    'submission_unknown'
  );
  const unknownSteps = await ai.ownerTaskSteps(userId, unknown.taskId);
  assert.deepEqual(
    unknownSteps.map((item) => [item.step, item.outcome]),
    [
      ['submission', 'unconfirmed'],
      ['acceptance', 'passed'],
    ]
  );
  const done = await submitModeratedTask(deps, {
    ...input,
    generate: async () => ({
      status: 'success',
      content: { texts: ['private result'], images: [] },
    }),
  });
  assert.equal(done.code, 'accepted');
  const steps = await ai.ownerTaskSteps(userId, done.taskId);
  assert.deepEqual(
    steps.map((item) => [item.step, item.outcome]),
    [
      ['delivery', 'passed'],
      ['output_review', 'passed'],
      ['generation', 'passed'],
      ['acceptance', 'passed'],
    ]
  );
  for (const step of steps) {
    assert.deepEqual(Object.keys(step).sort(), [
      'createdAt',
      'outcome',
      'step',
    ]);
    assert.ok(Number.isFinite(Date.parse(step.createdAt)));
  }
  assert.deepEqual(await ai.ownerTaskSteps('another-owner', done.taskId), []);
  const data = await admin('tasks_get', { id: done.taskId });
  assert.equal(data.result.texts[0], 'private result');
  assert.equal(data.legacy, undefined);
  const byCode = await admin('tasks_list', {
    search: '#' + done.taskId.slice(-8).toUpperCase(),
  });
  assert.deepEqual(
    byCode.items.map((row: { id: string }) => row.id),
    [done.taskId]
  );
  assert.equal(byCode.items[0].mediaType, 'text');
  assert.equal((await admin('tasks_list', { search: '#________' })).total, 0);
  assert.deepEqual(data.parameters, { quality: 'high' });
  const limited = await admin('tasks_get', { id: done.taskId }, [
    'admin.tasks.read',
  ]);
  assert.equal(limited.prompt, undefined);
  assert.equal(limited.email, undefined);
  assert.equal(limited.charge, undefined);
  await assert.rejects(
    admin('tasks_list', {}, ['admin.ai-tasks.read']),
    /Forbidden/
  );
  await assert.rejects(
    admin('tasks_logs', { id: done.taskId }, ['admin.tasks.read']),
    /Forbidden/
  );
  assert.equal((await admin('tasks_list', { category: 'ai' })).total, 2);
  await db()
    .update(schema.aiTask)
    .set({ deletedAt: new Date() })
    .where(eq(schema.aiTask.id, done.taskId));
  assert.deepEqual(await ai.ownerTaskSteps(userId, done.taskId), []);
  assert.equal((await admin('tasks_list', { category: 'ai' })).total, 1);
  await assert.rejects(
    admin('tasks_get', { id: done.taskId }),
    /Task not found/
  );
});
test('private storage fails closed without an explicitly registered matching adapter', async () => {
  assert.equal(await getPrivateTaskReadUrl('ai', 'moderated-ai/t/i'), '');
  registerPrivateTaskReader('ai', {
    getReadUrl: async () => 'https://example.test/signed',
  });
  assert.equal(
    await getPrivateTaskReadUrl('ai', 'moderated-ai/t/../other'),
    ''
  );
  assert.equal(
    await getPrivateTaskReadUrl('ai', 'moderated-ai/t/i'),
    'https://example.test/signed'
  );
});

test('AI reversals verify task ownership, preserve terminal state and settle once', async () => {
  const { grant, getBalance } = await import('../src/modules/credits/service');
  await grant({ userId, credits: 20 });
  const input = {
    userId,
    mediaType: 'text',
    provider: 'test',
    model: 'safe',
    prompt: 'private',
    costCredits: 5,
  };
  const first = await ai.createTask(input);
  const second = await ai.createTask(input);
  assert.equal(await getBalance(userId), 10);
  assert.equal((await admin('tasks_list', { search: first.id })).netCredits, 5);
  await db()
    .update(schema.aiTask)
    .set({ creditId: second.creditId })
    .where(eq(schema.aiTask.id, first.id));
  await ai.updateTask({ taskId: first.id, status: ai.AITaskStatus.FAILED });
  assert.equal(await getBalance(userId), 10);
  const wrong = await admin('tasks_get', { id: first.id });
  assert.equal(wrong.creditAudit, 'review');
  assert.equal(wrong.charge, undefined);
  await Promise.all(
    [1, 2].map(() =>
      ai.updateTask({ taskId: second.id, status: ai.AITaskStatus.FAILED })
    )
  );
  assert.equal(await getBalance(userId), 15);
  assert.equal(
    (await admin('tasks_list', { search: second.id })).netCredits,
    0
  );
  const logs = await admin('tasks_logs', { id: second.id });
  assert.equal(logs.items.filter((e: any) => e.kind === 'reversal').length, 1);
  const limited = await admin('tasks_logs', { id: second.id }, [
    'admin.tasks.logs',
  ]);
  const refund = groupTimeline(limited.items).find(
    (g) => g.latest.kind === 'reversal'
  );
  assert.equal(refund?.latest.status, 'failed');
  assert.equal(refund?.outcome, 'passed');
  assert.equal(refund?.detail.credits, undefined);
  assert.deepEqual(await ai.ownerTaskSteps(userId, second.id), []);
  await assert.rejects(
    ai.updateTask({ taskId: second.id, status: ai.AITaskStatus.SUCCESS })
  );
});
test('only registered task operations and linked runs can be read or updated', async () => {
  for (const name of ['ai_tasks_list', 'ai_tasks_get'])
    assert.throws(() => findOperation(name), { status: 404 });
  const id = 'detached-ai';
  await db().insert(schema.aiTask).values({
    id,
    userId,
    mediaType: 'text',
    provider: 'test',
    model: 'fixture',
    prompt: 'private',
    status: 'processing',
    scene: 'simple',
  });
  assert.equal((await admin('tasks_list', { search: id })).total, 0);
  for (const operation of ['tasks_get', 'tasks_logs']) {
    await assert.rejects(admin(operation, { id }), /Task not found/);
  }
  await assert.rejects(
    ai.updateTask({ taskId: id, status: ai.AITaskStatus.FAILED }),
    /Missing task run/
  );
  assert.equal(await ai.findTask(id, userId), undefined);
  assert.equal(
    (await ai.getTasks({ userId })).some((t) => t.id === id),
    false
  );
  const task = await ai.findTask(id);
  assert.equal(task?.status, 'processing');
  assert.ok(task);
  await assert.rejects(
    ai.bindModeratedProviderTask(task, 'new-receipt'),
    /Missing task run/
  );
  await assert.rejects(
    ai.finishModeratedTask(task, {
      failure: 'generation_failed',
      stage: 'generation',
    }),
    /Missing task run/
  );
  assert.equal((await ai.findTask(id))?.status, 'processing');
  assert.deepEqual(await ai.ownerTaskSteps(userId, id), []);
});

const adapter = {
  provider: 'fixture',
  key: 'test_account',
  storage: {
    async putPrivate() {},
    async getReadUrl() {
      return '';
    },
  },
  moderation: {
    async review() {
      return ['allow' as const];
    },
  },
};
const processing = (providerTaskId: string, owner = userId) => ({
  userId: owner,
  provider: adapter.provider,
  mediaType: 'text' as const,
  model: 'test',
  prompt: 'fixture',
  async generate() {
    return { status: 'processing' as const, providerTaskId };
  },
});
const complete = (providerTaskId: string) => ({
  providerTaskId,
  generation: {
    status: 'success' as const,
    content: { images: [], texts: ['review me'] },
  },
});
async function eventually(done: () => Promise<boolean>) {
  const until = Date.now() + 3000;
  while (!(await done())) {
    assert.ok(Date.now() < until, 'timed out waiting for task');
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('background checks survive disconnect, retry a failed read, and share owner refresh', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let submissions = 0,
    reads = 0;
  const poller = createModeratedTaskPoller({
    ...adapter,
    async query({ providerTaskId }) {
      reads++;
      if (reads === 1) throw new Error('transient');
      ready.resolve();
      await release.promise;
      return complete(providerTaskId);
    },
  });
  t.after(() => poller.stop());
  const start = await getBalance(userId);
  await grant({ userId, credits: 2 });
  const input = processing('retry');
  const result = await submitModeratedTask(poller.deps, {
    ...input,
    costCredits: 1,
    async generate() {
      submissions++;
      return input.generate();
    },
  });
  assert.equal(result.code, 'accepted');
  const inbox = await ai.ownerTaskRows(userId, 'inbox');
  assert.ok(
    inbox.some((row) => row.id === result.taskId && row.status === 'processing')
  );
  assert.ok(!('prompt' in inbox[0]) && !('taskInfo' in inbox[0]));
  assert.equal(
    (await ai.ownerTaskRows('someone-else', 'all', 1, result.taskId)).length,
    0
  );
  await poller.refresh('someone-else', result.taskId);
  assert.equal(reads, 0);
  t.mock.timers.tick(8000);
  await eventually(async () => reads === 1);
  assert.equal((await ai.findTask(result.taskId))?.status, 'processing');
  assert.equal(await getBalance(userId), start + 1);
  t.mock.timers.tick(16000);
  await eventually(async () => reads === 2);
  await ready.promise;
  const requests = Array.from({ length: 4 }, () =>
    poller.refresh(userId, result.taskId)
  );
  await new Promise((resolve) => setImmediate(resolve));
  release.resolve();
  await Promise.all(requests);
  assert.equal((await tasks.findTaskRun(result.taskId))?.status, 'success');
  t.mock.timers.tick(300000);
  await poller.refresh(userId, result.taskId);
  assert.ok(
    (await ai.ownerTaskRows(userId, 'inbox')).some(
      (row) => row.id === result.taskId && row.status === 'success'
    )
  );
  assert.equal(await ai.readTaskNotice('someone-else', result.taskId), false);
  await Promise.all([
    ai.readTaskNotice(userId, result.taskId),
    ai.readTaskNotice(userId, result.taskId),
  ]);
  assert.ok(
    !(await ai.ownerTaskRows(userId, 'inbox')).some(
      (row) => row.id === result.taskId
    )
  );
  assert.equal(
    (await ai.ownerTaskRows(userId, 'success', 1, result.taskId)).length,
    1
  );
  assert.equal(submissions, 1);
  assert.equal(reads, 2);
  assert.equal(await getBalance(userId), start + 1);
});

test('restart resumes opted-in bound tasks only and rejects mismatched responses', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const seen: string[] = [];
  const options = {
    ...adapter,
    key: 'restart',
    async query({ providerTaskId }: { providerTaskId: string }) {
      seen.push(providerTaskId);
      return complete(seen.length === 1 ? 'wrong' : providerTaskId);
    },
  };
  const before = createModeratedTaskPoller(options);
  const result = await submitModeratedTask(before.deps, processing('expected'));
  assert.equal(result.code, 'accepted');
  await submitModeratedTask(adapter, {
    ...processing('legacy'),
    options: { pollingKey: 'restart' },
  });
  const other = createModeratedTaskPoller({ ...options, key: 'other_account' });
  await submitModeratedTask(other.deps, processing('other'));
  other.stop();
  const invalid = await submitModeratedTask(
    before.deps,
    processing('bad?token')
  );
  assert.equal(invalid.code, 'accepted');
  assert.equal(
    (await tasks.findTaskRun(invalid.taskId))?.anomaly,
    'submission_unknown'
  );
  before.stop();
  const after = createModeratedTaskPoller(options);
  t.after(() => after.stop());
  await after.resume();
  await after.resume();
  t.mock.timers.tick(8000);
  await eventually(async () => seen.length > 0);
  assert.equal((await ai.findTask(result.taskId))?.status, 'processing');
  t.mock.timers.tick(16000);
  await eventually(
    async () => (await ai.findTask(result.taskId))?.status === 'success'
  );
  assert.deepEqual(seen, ['expected', 'expected']);
});

test('different owners complete without waiting for a slow receipt and checks stay bounded', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hold = Promise.withResolvers<void>();
  let active = 0,
    peak = 0;
  const seen = new Set<string>();
  const poller = createModeratedTaskPoller({
    ...adapter,
    key: 'parallel',
    async query({ providerTaskId }) {
      active++;
      peak = Math.max(peak, active);
      seen.add(providerTaskId);
      if (providerTaskId === 'slow') await hold.promise;
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      return complete(providerTaskId);
    },
  });
  t.after(() => {
    hold.resolve();
    poller.stop();
  });
  const owners = Array.from({ length: 12 }, (_, i) => 'account-' + i);
  await db()
    .insert(schema.user)
    .values(
      owners.map((id) => ({ id, name: id, email: id + '@example.test' }))
    );
  const ids: string[] = [];
  for (const [i, owner] of owners.entries()) {
    await grant({ userId: owner, credits: 1 });
    const result = await submitModeratedTask(poller.deps, {
      ...processing(i ? owner : 'slow', owner),
      costCredits: 1,
    });
    assert.equal(result.code, 'accepted');
    ids.push(result.taskId);
  }
  t.mock.timers.tick(8000);
  const successes = async () =>
    (await Promise.all(ids.map((id) => ai.findTask(id)))).filter(
      (v) => v?.status === 'success'
    ).length;
  await eventually(async () => (await successes()) === 11);
  assert.equal((await ai.findTask(ids[0]))?.status, 'processing');
  hold.resolve();
  await eventually(async () => (await successes()) === 12);
  assert.equal(seen.size, 12);
  assert.ok(peak > 1 && peak <= 4);
  for (const owner of owners) assert.equal(await getBalance(owner), 0);
});

test('an APIMart transport error after debit has no receipt, retry, or refund', async (t) => {
  const { APIMartProvider } = await import('../src/core/ai/apimart');
  const { AIMediaType } = await import('../src/core/ai/types');
  const client = new APIMartProvider({ apiKey: 'fixture' });
  const before = await getBalance(userId);
  await grant({ userId, credits: 1 });
  const request = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('disconnected');
  });
  const provider = 'apimart';
  let reads = 0;
  const poller = createModeratedTaskPoller({
    ...adapter,
    provider,
    async query() {
      reads++;
      return undefined;
    },
  });
  t.after(() => poller.stop());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const result = await submitModeratedTask(poller.deps, {
    userId,
    provider,
    model: 'test',
    mediaType: 'image',
    prompt: 'fixture',
    costCredits: 1,
    async generate() {
      const response = await client.generate({
        params: {
          model: 'test',
          prompt: 'fixture',
          mediaType: AIMediaType.IMAGE,
        },
      });
      return { status: 'processing', providerTaskId: response.taskId };
    },
  });
  assert.equal(result.code, 'accepted');
  await poller.resume();
  t.mock.timers.tick(300000);
  await poller.refresh(userId, result.taskId);
  assert.equal(request.mock.callCount(), 1);
  assert.equal(reads, 0);
  assert.equal(
    (await tasks.findTaskRun(result.taskId))?.anomaly,
    'submission_unknown'
  );
  assert.equal((await ai.findTask(result.taskId))?.taskId, null);
  assert.equal(await getBalance(userId), before);
});

test('provider rejection and generation safety failures retain only stable diagnostics', async () => {
  const { ProviderRejection, providerDiagnostics } =
    await import('../src/core/ai/provider-diagnostics');
  for (const stage of ['submission', 'generation'] as const) {
    const result = await submitModeratedTask(
      {
        storage: {
          async putPrivate() {},
          async getReadUrl() {
            return '';
          },
        },
        moderation: {
          async review() {
            return ['allow' as const];
          },
        },
      },
      {
        userId,
        mediaType: 'text',
        provider: 'test',
        model: 'model',
        prompt: 'private prompt',
        generate: async () => {
          const diagnostics = providerDiagnostics(
            400,
            stage === 'submission' ? 'rejected' : 'failed',
            {
              error: {
                message: 'content policy violation private-user-payload',
              },
            }
          );
          if (stage === 'submission') throw new ProviderRejection(diagnostics);
          return { status: 'failed', diagnostics };
        },
      }
    );
    assert.equal(result.code, 'accepted');
    const run = await tasks.findTaskRun(result.taskId);
    assert.equal(run?.errorCode, 'provider_' + stage + '_blocked');
    assert.equal(run?.stage, stage);
    const steps = await ai.ownerTaskSteps(userId, result.taskId);
    assert.equal(steps[0].step, stage);
    assert.equal(steps[0].outcome, 'failed');
    assert.doesNotMatch(
      JSON.stringify(steps),
      /private|policy|diagnostics|provider/i
    );
    const events = await db()
      .select()
      .from(schema.taskEvent)
      .where(eq(schema.taskEvent.runId, result.taskId));
    const summary = JSON.stringify(events);
    assert.match(summary, /content_policy/);
    assert.doesNotMatch(summary, /private-user-payload|private prompt/);
  }
});

test('failure checkpoints keep their real stage when a best-effort start event could not be recorded', async (t) => {
  // A failed trace must never relabel a storage failure as a review failure.
  await db().$client.execute(
    "CREATE TRIGGER skip_trace BEFORE INSERT ON task_event WHEN NEW.kind IN ('result_received', 'storage_started') BEGIN SELECT RAISE(ABORT, 'missing trace'); END"
  );
  t.after(async () => {
    await db().$client.execute('DROP TRIGGER skip_trace');
  });
  const stages = [];
  for (const store of [false, true]) {
    const result = await submitModeratedTask(
      {
        ...adapter,
        storage: {
          ...adapter.storage,
          async putPrivate() {
            throw new Error('fixture storage unavailable');
          },
        },
      },
      {
        ...processing('fixture-stage'),
        generate: async () => ({
          status: 'success',
          content: {
            texts: [],
            images: store
              ? [{ mimeType: 'image/png', bytes: new Uint8Array([1]) }]
              : [],
          },
        }),
      }
    );
    assert.equal(result.code, 'accepted');
    const log = await admin('tasks_logs', { id: result.taskId });
    const [last] = groupTimeline(log.items);
    assert.equal(last.outcome, 'failed');
    assert.equal(last.detail.errorCode, 'result_unavailable');
    const steps = await ai.ownerTaskSteps(userId, result.taskId);
    assert.equal(steps[0].outcome, 'failed');
    assert.equal(steps[0].step, last.latest.stage);
    stages.push(last.latest.stage);
  }
  assert.deepEqual(stages, ['generation', 'storage']);
});

test('accepted user tasks include anomalies exactly once and never expose system or service jobs', async () => {
  const key = 'poster_job';
  const registered = taskTypes as TaskType[];
  registered.push(defineTaskType({ key, category: 'design', name: 'Poster' }));
  try {
    const guest = 'poster-guest';
    const service = 'poster-service';
    await db()
      .insert(schema.user)
      .values([
        {
          id: guest,
          type: 'guest',
          email: 'guest@example.test',
          name: 'Guest',
        },
        {
          id: service,
          type: 'api',
          email: 'agent@example.test',
          name: 'Agent',
        },
      ]);
    const create = (userId?: string) =>
      tasks.createTaskRun({ typeKey: key, userId, source: 'api' });
    const succeeded = await create(userId);
    const failed = await create(guest);
    const waiting = await create(userId);
    const overdue = await create(guest);
    const canceled = await create(userId);
    await tasks.completeTask(succeeded.id);
    await tasks.failTask(failed.id, 'generation_failed');
    await tasks.transitionTask(waiting.id, {
      status: 'waiting',
      anomaly: 'submission_unknown',
    });
    await db()
      .update(schema.taskRun)
      .set({ deadlineAt: new Date(0) })
      .where(eq(schema.taskRun.id, overdue.id));
    await tasks.cancelTask(canceled.id);

    const internal = await tasks.createTaskRun({
      typeKey: 'traffic_google_sync',
      userId,
      source: 'admin',
    });
    const scheduled = await tasks.createTaskRun({
      typeKey: 'traffic_google_sync',
      source: 'scheduler',
    });
    const unregistered = await create(userId);
    const mismatch = await create(userId);
    await db()
      .update(schema.taskRun)
      .set({ typeKey: 'unregistered' })
      .where(eq(schema.taskRun.id, unregistered.id));
    await db()
      .update(schema.taskRun)
      .set({ category: 'other' })
      .where(eq(schema.taskRun.id, mismatch.id));
    const hidden = [
      internal,
      scheduled,
      unregistered,
      mismatch,
      await create(service),
      await create(),
    ];
    for (const job of hidden) {
      await tasks.failTask(job.id, 'task_failed');
      assert.equal((await admin('tasks_list', { search: job.id })).total, 0);
      for (const op of ['tasks_get', 'tasks_logs'])
        await assert.rejects(admin(op, { id: job.id }), /Task not found/);
    }
    for (const owner of [userId, service])
      await tasks.rejectTaskRequest(
        tasks.beginTaskRequest({ typeKey: key, userId: owner }),
        { stage: 'validation', reason: 'invalid_input' }
      );
    assert.equal(
      (await admin('tasks_rejections', { typeKey: key })).occurrences,
      1
    );

    const list = (input = {}) =>
      admin('tasks_list', { typeKey: key, ...input });
    const all = await list();
    const items = (result: typeof all) =>
      result.items.map((row: { id: string }) => row.id).sort();
    const flagged = [failed.id, waiting.id, overdue.id].sort();
    assert.deepEqual(
      items(all),
      [...flagged, canceled.id, succeeded.id].sort()
    );
    assert.deepEqual(
      [
        all.total,
        all.success,
        all.failed,
        all.running,
        all.canceled,
        all.stale,
        all.anomalous,
      ],
      [5, 1, 1, 2, 1, 1, 3]
    );
    assert.equal(all.groups.length, 1);
    assert.equal(all.groups[0].total, all.total);
    assert.equal(all.groups[0].anomalous, all.anomalous);
    assert.deepEqual(items(await list({ anomaly: 'any' })), flagged);
    assert.deepEqual(items(await list({ status: 'failed' })), [failed.id]);
    assert.deepEqual(
      items(await list({ status: 'running' })),
      [waiting.id, overdue.id].sort()
    );
    assert.deepEqual(items(await list({ status: 'stale' })), [overdue.id]);
    assert.deepEqual(
      items(await list({ userType: 'guest' })),
      [failed.id, overdue.id].sort()
    );
    assert.deepEqual(items(await list({ userType: 'user', anomaly: 'any' })), [
      waiting.id,
    ]);
    assert.deepEqual(items(await list({ anomaly: 'submission_unknown' })), [
      waiting.id,
    ]);
    assert.equal((await list({ page: 2, pageSize: 2 })).total, 5);
  } finally {
    registered.pop();
  }
});

test('a system job with an AI result and a real owner cannot enter user history, previews or notices', async () => {
  const registry = taskTypes as TaskType[];
  const typeKey = 'scheduled_analysis';
  registry.push(
    defineTaskType({
      key: typeKey,
      category: 'ai',
      name: 'Scheduled analysis',
      logCategory: 'scheduled',
    })
  );
  try {
    const task = await ai.createTask({
      userId,
      typeKey,
      mediaType: 'text',
      model: 'fixture',
      provider: 'test',
      prompt: 'internal',
      moderated: true,
      moderationPolicy: 'off',
    });
    assert.equal((await admin('tasks_list', { search: task.id })).total, 0);
    for (const filter of ['inbox', 'all', 'active'] as const)
      assert.deepEqual(await ai.ownerTaskRows(userId, filter, 1, task.id), []);
    assert.deepEqual(await ai.ownerTaskSteps(userId, task.id), []);
    assert.equal(await ai.findTask(task.id, userId), undefined);
    assert.equal(await ai.readTaskNotice(userId, task.id), false);
    assert.equal(
      (await admin('logs_list', { category: 'scheduled', q: task.id })).total,
      1
    );
  } finally {
    registry.pop();
  }
});

test('submission pages are limited to same-origin registered paths and cannot be injected through options', async () => {
  const { toolTaskEntry } = await import('../src/server/task-entry');
  const path = '/events/winter-poster';
  const entry = (referer?: string) =>
    toolTaskEntry(
      new Request('https://site.example/api/tools/poster', {
        headers: referer ? { referer } : {},
      }),
      'winter-poster',
      [path]
    );
  const accepted = entry(
    'https://site.example' + path + '?token=hidden#private'
  );
  assert.equal(accepted.tool, 'winter-poster');
  assert.equal(accepted.page, path);
  for (const raw of [
    undefined,
    'malformed',
    'https://other.example' + path,
    'https://site.example/settings/profile',
    'https://site.example' + path + '-copy',
    'https://site.example/secret/abc',
  ]) {
    assert.equal(entry(raw).page, undefined);
  }
  const run = await tasks.createTaskRun({
    id: 'event:poster.1_2',
    typeKey: type.key,
    userId,
    entry: accepted,
    source: 'tool',
    parameters: { entry: { tool: 'spoof', page: '/secret' }, size: 'small' },
  });
  const list = await admin('tasks_list', { search: run.id });
  const { taskReference } = await import('../src/lib/task-labels');
  const byReference = await admin('tasks_list', {
    search: taskReference(run.id),
  });
  assert.equal(byReference.items[0]?.id, run.id);
  assert.deepEqual(list.items[0].entry, accepted);
  assert.equal(list.items[0].parameters, undefined);
  const detail = await admin('tasks_get', { id: run.id });
  assert.deepEqual(detail.entry, accepted);
  assert.deepEqual(detail.parameters, { size: 'small' });
  assert.doesNotMatch(
    JSON.stringify([list, detail, run]),
    /spoof|secret|hidden|token=|#private/
  );
});
