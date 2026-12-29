import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'log-center-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + join(dir, 'logs.db'),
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
const { executeAdmin, findOperation } =
  await import('../src/server/admin/execute');
const { recordSystemLog } = await import('../src/server/system-log');
const { taskTypes, defineTaskType } = await import('../src/config/tasks');
const registered = taskTypes as (typeof taskTypes)[number][];
const baseline = await executeAdmin(
  findOperation('logs_list'),
  {},
  {
    userId: 'bootstrap',
    permissions: ['admin.logs.read'],
  }
);
assert.equal(baseline.status, 200);
assert.equal((await baseline.json()).data.total, 0);
registered.push(
  defineTaskType({
    key: 'report_sync',
    name: 'Report synchronization',
    category: 'maintenance',
    logCategory: 'sync',
  })
);
const userId = 'log-admin';
const now = new Date(Date.now());
after(async () => {
  db().$client.close();
  await rm(dir, { recursive: true, force: true });
});
const list = async (
  input: Record<string, unknown> = {},
  permissions = ['*'],
  tokenId?: string
) => {
  const response = await executeAdmin(findOperation('logs_list'), input, {
    userId,
    permissions,
    tokenId,
  });
  const body = await response.json();
  assert.equal(response.status, 200, body.message);
  return body.data;
};
await db()
  .insert(schema.user)
  .values({ id: userId, name: 'Operator', email: 'admin@example.test' });
await db()
  .insert(schema.taskRun)
  .values(
    ['partial_sync', 'sync_unavailable', null].map((errorCode, i) => ({
      id: 'sync-' + i,
      requestId: 'request-' + i,
      typeKey: 'report_sync',
      category: 'analytics',
      provider: 'reports',
      source: 'scheduler',
      stage: errorCode ? 'failed' : 'success',
      status: errorCode ? 'failed' : 'success',
      errorCode,
      createdAt: now,
      updatedAt: now,
      finishedAt: new Date(now.getTime() + 3000),
      version: 1,
      parameters: 'private-data',
    }))
  );
await db().insert(schema.taskEvent).values({
  id: 'event-1',
  runId: 'sync-0',
  kind: 'transition',
  stage: 'processing',
  status: 'processing',
  createdAt: now,
  version: 1,
  detail: 'private-detail',
});
await db().insert(schema.taskRequest).values({
  id: 'r1',
  userId,
  typeKey: 'report_sync',
  stage: 'validation',
  reason: 'sync_busy',
  durationMs: 25,
  createdAt: now,
});
await db()
  .insert(schema.adminExecution)
  .values(
    ['posts_create', 'tasks_list'].map((operation, i) => ({
      id: 'op-' + i,
      userId,
      operation,
      tokenId: 'private-token',
      inputHash: 'private-hash',
      response: 'private-body',
      targetId: 'post-42',
      createdAt: now,
      status: 'completed',
      completedAt: now,
    }))
  );
await Promise.all(
  (['scheduled', 'exception', 'audit', 'other'] as const).map((category) =>
    recordSystemLog({
      category,
      event: category + '_test',
      source: 'runner',
      actorId: userId,
      level: category === 'exception' ? 'error' : 'success',
      reference: 'https://example.test/private-link',
      code: 'sensitive data',
    })
  )
);
test('read-only aggregate projects safe rows, keeps partial status and excludes read journal', async () => {
  const all = await list();
  assert.equal(all.total, 9);
  assert.deepEqual(all.stats, { today: 9, error: 2, warning: 2, audit: 2 });
  assert.doesNotMatch(
    JSON.stringify(all),
    /private-|sensitive data|example.test/
  );
  const sync = await list({
    category: 'sync',
    level: 'warning',
    source: 'REPORTS',
    q: 'partial_sync',
  });
  assert.equal(sync.total, 1);
  assert.equal(sync.items[0].durationMs, 3000);
  assert.equal(sync.items[0].trigger, 'scheduler');
  assert.deepEqual(sync.items[0].steps, [
    { stage: 'processing', status: 'processing', createdAt: now.getTime() },
  ]);
  assert.equal(sync.items[0].createdAt, now.getTime());
  assert.equal(
    (await list({ category: 'audit', actor: 'oper', q: 'post-42' })).total,
    1
  );
  assert.equal((await list({ q: '%' })).total, 0);
  assert.equal((await list({ until: now.getTime() })).total, 0);
  assert.equal((await list({ from: now.getTime() })).total, 9);
  const pages = await Promise.all(
    [1, 2, 3].map((page) => list({ page, pageSize: 3 }))
  );
  assert.equal(
    new Set(pages.flatMap((p) => p.items.map((i: { id: string }) => i.id)))
      .size,
    9
  );
});
test('audit requires independent privileges even in filters, counters and agent requests', async () => {
  for (const permissions of [
    ['admin.logs.read'],
    ['admin.*'],
    ['admin.logs.*'],
  ]) {
    const data = await list({}, permissions);
    assert.equal(data.canAudit, false);
    assert.equal(data.total, 7);
    assert.equal(data.stats.audit, 0);
    assert.equal(
      (
        await executeAdmin(
          findOperation('logs_list'),
          { category: 'audit' },
          { userId, permissions }
        )
      ).status,
      403
    );
  }
  assert.equal((await list({}, ['*'], 'agent')).total, 7);
  assert.equal(
    (await list({}, ['admin.logs.read', 'admin.logs.audit.read'])).total,
    9
  );
  await assert.rejects(() => list({}, ['admin.tasks.read']), /Forbidden/);
});

test('logs without user access show stable actor IDs and never search account names', async () => {
  const permissions = ['admin.logs.read'];
  const out = await list({ actor: 'log-admin' }, permissions);
  assert.ok(out.total > 0);
  assert.equal(out.items[0].actor, 'log-admin');
  for (const filter of [{ actor: 'Operator' }, { q: 'Operator' }]) {
    assert.equal((await list(filter, permissions)).total, 0);
    assert.ok(
      (await list(filter, [...permissions, 'admin.users.read'])).total > 0
    );
  }
});

test('registered system jobs stay outside product runs, detail, events and rejected attempts', async () => {
  const actor = { userId, permissions: ['*'] };
  const call = (name: string, input: Record<string, unknown>) =>
    executeAdmin(findOperation(name), input, actor);
  const list = await call('tasks_list', { typeKey: 'report_sync' });
  assert.equal((await list.json()).data.total, 0);
  const rejected = await call('tasks_rejections', { typeKey: 'report_sync' });
  assert.equal((await rejected.json()).data.total, 0);
  for (const name of ['tasks_get', 'tasks_logs'])
    assert.equal((await call(name, { id: 'sync-0' })).status, 404);
});

test('new sync jobs use their registered log category and remain outside product totals', async () => {
  const { taskTypes, defineTaskType } = await import('../src/config/tasks');
  const jobs = taskTypes as (typeof taskTypes)[number][];
  const type = defineTaskType({
    key: 'report_refresh',
    name: 'Report refresh',
    category: 'analytics',
    logCategory: 'sync',
  });
  jobs.push(type);
  try {
    const tasks = await import('../src/modules/tasks/service');
    const job = await tasks.createTaskRun({
      typeKey: type.key,
      source: 'scheduler',
    });
    const report = await list({ category: 'sync', q: job.id });
    assert.equal(report.total, 1);
    assert.equal(report.items[0].event, type.key);
    const response = await executeAdmin(
      findOperation('tasks_list'),
      { typeKey: type.key },
      { userId, permissions: ['*'] }
    );
    assert.equal((await response.json()).data.total, 0);
  } finally {
    jobs.splice(jobs.indexOf(type), 1);
  }
});

test('copied log IDs can be queried and masked historical targets are not searchable', async () => {
  const run = await list({ q: 'run:sync-0' });
  assert.equal(run.total, 1);
  assert.equal(run.items[0].id, 'run:sync-0');
});
test('audit search excludes redacted historical targets', async () => {
  await db().insert(schema.adminExecution).values({
    id: 'hidden-target',
    userId,
    operation: 'posts_update',
    targetId: 'https://example.test/masked-marker',
    inputHash: 'unavailable',
    createdAt: now,
    status: 'completed',
  });
  const audit = await list({ q: 'hidden-target' });
  assert.equal(audit.items[0].reference, null);
  assert.equal((await list({ q: 'masked-marker' })).total, 0);
});

test('product-task APIs do not return or search provider URLs', async () => {
  const historical =
    'https://provider.example.test/run/signed?token=test-secret';
  await db()
    .insert(schema.aiTask)
    .values(
      [
        { id: 'unsafe-url', taskId: historical },
        { id: 'safe-id', taskId: 'stable-id' },
      ].map((entry) => ({
        ...entry,
        userId,
        mediaType: 'image',
        provider: 'provider',
        model: 'model',
        prompt: 'private prompt',
        status: 'success',
      }))
    );
  await db()
    .insert(schema.taskRun)
    .values(
      [
        { id: 'unsafe-url', providerTaskId: historical },
        { id: 'safe-id', providerTaskId: 'stable-id' },
      ].map((entry) => ({
        ...entry,
        requestId: 'request-' + entry.id,
        userId,
        typeKey: 'ai',
        category: 'ai',
        stage: 'delivery',
        status: 'success',
        createdAt: now,
        updatedAt: now,
        finishedAt: now,
        version: 1,
      }))
    );
  const call = async (
    name: string,
    input: Record<string, unknown>,
    permissions = ['*']
  ) => {
    const response = await executeAdmin(findOperation(name), input, {
      userId,
      permissions,
    });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const data = await call('tasks_list', { search: 'unsafe-url' });
  assert.equal(data.items[0].providerTaskId, null);
  assert.equal((await call('tasks_list', { search: historical })).total, 0);
  assert.equal(
    (await call('tasks_list', { search: 'stable-id' })).items[0].providerTaskId,
    'stable-id'
  );
  assert.equal(
    (await call('tasks_get', { id: 'unsafe-url' })).providerTaskId,
    null
  );
  assert.equal(
    (await call('tasks_get', { id: 'unsafe-url' }, ['admin.tasks.*'])).prompt,
    undefined
  );
  assert.equal(
    (
      await call('tasks_get', { id: 'unsafe-url' }, [
        'admin.tasks.read',
        'admin.tasks.content',
      ])
    ).prompt,
    'private prompt'
  );
});

test('a failed log insert never propagates private database errors', async (t) => {
  await db().$client.execute(
    "CREATE TRIGGER fail_log BEFORE INSERT ON system_log BEGIN SELECT RAISE(ABORT, 'sensitive fixture'); END"
  );
  const warn = t.mock.method(console, 'warn', () => {});
  await recordSystemLog({
    category: 'exception',
    level: 'error',
    event: 'http_5xx',
    source: 'server',
  });
  assert.deepEqual(
    warn.mock.calls.map((call) => call.arguments),
    [['system_log_write_failed']]
  );
});
