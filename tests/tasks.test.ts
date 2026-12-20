import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { defineTaskType, taskTypes, type TaskType } from '../src/config/tasks';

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
  const done = await submitModeratedTask(deps, {
    ...input,
    generate: async () => ({
      status: 'success',
      content: { texts: ['private result'], images: [] },
    }),
  });
  assert.equal(done.code, 'accepted');
  const data = await admin('tasks_get', { id: done.taskId });
  assert.equal(data.result.texts[0], 'private result');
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
  const legacy = await admin('ai_tasks_list', {}, ['admin.ai-tasks.read']);
  assert.equal(legacy.total, 2);
  assert.equal((await admin('tasks_list', { category: 'ai' })).total, 2);
  await db()
    .update(schema.aiTask)
    .set({ deletedAt: new Date() })
    .where(eq(schema.aiTask.id, done.taskId));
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
  await assert.rejects(
    ai.updateTask({ taskId: second.id, status: ai.AITaskStatus.SUCCESS })
  );
});
test('legacy tasks appear once with no invented event history and preserve AI-only access', async () => {
  await db().insert(schema.aiTask).values({
    id: 'archived-ai',
    userId,
    mediaType: 'text',
    provider: 'old',
    model: 'model',
    prompt: 'private',
    status: 'success',
  });
  const found = await admin('tasks_list', { search: 'archived-ai' });
  assert.equal(found.total, 1);
  assert.equal(found.items[0].legacy, true);
  assert.equal((await admin('tasks_logs', { id: 'archived-ai' })).total, 0);
  const old = await admin('ai_tasks_get', { id: 'archived-ai' }, [
    'admin.ai-tasks.read',
  ]);
  assert.equal(old.prompt, undefined);
  await assert.rejects(
    admin('ai_tasks_get', { id: 'archived-ai' }, ['admin.tasks.read']),
    /Forbidden/
  );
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
    (await ai.ownerTaskRows(userId, 'completed', 1, result.taskId)).length,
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
    const events = await db()
      .select()
      .from(schema.taskEvent)
      .where(eq(schema.taskEvent.runId, result.taskId));
    const summary = JSON.stringify(events);
    assert.match(summary, /content_policy/);
    assert.doesNotMatch(summary, /private-user-payload|private prompt/);
  }
});
