import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

// Isolated SQLite database; no application modules load before the env is set.
// Real concurrency needs Postgres/MySQL (SQLite serializes writers), so these
// cover the guards' sequential behavior.
const directory = await mkdtemp(
  join(tmpdir(), 'xianfeng-tanstack-credits-test-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  AUTH_SECRET: 'isolated-credits-test-secret-not-a-real-credential',
  NODE_ENV: 'test',
  VITE_APP_URL: 'http://localhost:3000',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=./src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const { db } = await import('../src/core/db');
const { credit, user } = await import('../src/config/db/schema');
const { CreditSpendBudgetError, consume, getBalance, grant, revoke } =
  await import('../src/modules/credits/service');

after(async () => {
  await rm(directory, { recursive: true, force: true });
});

const userId = 'user-credits';
await db()
  .insert(user)
  .values({ id: userId, name: 'User', email: 'credits@example.test' });

const consumeRecords = () =>
  db()
    .select()
    .from(credit)
    .where(
      and(eq(credit.userId, userId), eq(credit.transactionType, 'consume'))
    );

test('consuming more than the balance changes nothing', async () => {
  await grant({ userId, credits: 30, description: 'a' });
  await grant({ userId, credits: 20, description: 'b' });

  const result = await consume({ userId, credits: 60 });
  assert.equal(result.success, false);
  assert.equal(await getBalance(userId), 50);
  assert.equal((await consumeRecords()).length, 0);
});

test('a consume spanning several grants deducts exactly once', async () => {
  const result = await consume({ userId, credits: 40 });
  assert.equal(result.success, true);
  assert.equal(await getBalance(userId), 10);
  assert.equal((await consumeRecords()).length, 1);
});

test('revoking the same consumption twice restores it once', async () => {
  const [record] = await consumeRecords();
  await revoke(record.id);
  await revoke(record.id);
  assert.equal(await getBalance(userId), 50);
});

test('consume rejects non-positive or fractional amounts', async () => {
  for (const credits of [0, -5, 1.5]) {
    await assert.rejects(consume({ userId, credits }));
  }
  assert.equal(await getBalance(userId), 50);
});

test('a spend beyond 10,000 grants can commit and be revoked while the planning budget fails explicitly', async () => {
  const owner = 'fragmented-balance';
  await db().insert(user).values({
    id: owner,
    name: owner,
    email: 'fragmented@example.test',
  });
  await db().run(sql`
    with recursive grants(n) as (
      select 12001 union all select n - 1 from grants where n > 1
    )
    insert into ${credit} (
      id, user_id, transaction_no, transaction_type, credits, remaining_credits,
      status, created_at, updated_at
    )
    select printf('fragment-%05d', n), ${owner}, printf('grant-%05d', n),
      'grant', 1, 1, 'active', 10, 10
    from grants
  `);

  const records = () =>
    db()
      .select()
      .from(credit)
      .where(
        and(eq(credit.userId, owner), eq(credit.transactionType, 'consume'))
      );
  await assert.rejects(
    consume({ userId: owner, credits: 12_001 }),
    CreditSpendBudgetError
  );
  assert.equal(await getBalance(owner), 12_001);
  assert.deepEqual(await records(), []);

  const { createTask } = await import('../src/modules/ai-tasks/service');
  const { imageToolCreditError } =
    await import('../src/server/ai-tasks/image-tool');
  const { taskRequest, aiTask } = await import('../src/config/db/schema');
  const code = 'credit_spend_budget_exceeded';
  await assert.rejects(
    createTask({
      userId: owner,
      mediaType: 'image',
      model: 'fixture',
      provider: 'fixture',
      prompt: 'test',
      costCredits: 12_001,
    }),
    CreditSpendBudgetError
  );
  const response = imageToolCreditError(new CreditSpendBudgetError())!;
  assert.equal(response.status, 409);
  assert.equal((await response.json()).message, code);
  const [rejected] = await db()
    .select()
    .from(taskRequest)
    .where(eq(taskRequest.userId, owner));
  assert.equal(rejected.reason, code);
  assert.equal(rejected.stage, 'credits');
  assert.deepEqual(
    await db().select().from(aiTask).where(eq(aiTask.userId, owner)),
    []
  );
  const { POST } = await import('../src/server/admin/handlers/users-credits');
  const admin = await POST({
    request: new Request('http://localhost/api/admin/users/credits', {
      method: 'POST',
      body: JSON.stringify({ userId: owner, action: 'deduct', credits: 12001 }),
    }),
    actor: { userId: 'admin', permissions: ['admin.credits.write'] },
    params: {},
  } as Parameters<typeof POST>[0]);
  assert.equal(admin.status, 409);
  assert.equal((await admin.json()).message, code);

  const { planConsume } = await import('../src/modules/credits/service');
  const { atomic } = await import('../src/core/db/atomic');
  const plan = await planConsume({ userId: owner, credits: 12000 });
  assert(plan);
  await assert.rejects(
    atomic((q) => [
      ...plan.steps(q),
      q.insert(credit).values(plan.consumedCredit),
    ])
  );
  assert.equal(await getBalance(owner), 12001);
  assert.deepEqual(await records(), []);
  const result = await consume({ userId: owner, credits: 10_001 });
  assert.equal(result.success, true);
  assert.equal(await getBalance(owner), 2_000);
  const [receipt] = await records();
  const allocations = JSON.parse(receipt.consumedDetail!);
  assert.deepEqual(
    allocations.map((item: { creditId: string }) => item.creditId),
    Array.from(
      { length: 10_001 },
      (_, i) => `fragment-${String(i + 1).padStart(5, '0')}`
    )
  );
  await revoke(receipt.id);
  await revoke(receipt.id);
  assert.equal(await getBalance(owner), 12_001);

  await db().delete(credit).where(eq(credit.id, 'fragment-12001'));
  assert.equal(
    (await consume({ userId: owner, credits: 12_001 })).success,
    false
  );
  assert.equal(await getBalance(owner), 12_000);
  const atBudget = await consume({ userId: owner, credits: 12_000 });
  assert.equal(atBudget.success, true);
  assert.equal(await getBalance(owner), 0);
  await revoke(atBudget.consumedCredit!.id);
  assert.equal(await getBalance(owner), 12000);
});
