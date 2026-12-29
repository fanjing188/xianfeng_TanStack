import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

// Isolated database; no application modules load before the env is set.
// Default: a temp SQLite file (the batch path). ATOMIC_D1=1 runs the same
// scenarios on Cloudflare's local D1 (workerd, via wrangler) — the real D1
// batch and error semantics. ATOMIC_PG_URL (a Postgres server URL) uses a
// throwaway database for the transaction path — run via `pnpm test:atomic:pg`,
// which maps the schema to schema.postgres.ts.
const directory = await mkdtemp(
  join(tmpdir(), 'xianfeng-tanstack-atomic-test-')
);
const pgServer = process.env.ATOMIC_PG_URL;
const useD1 = process.env.ATOMIC_D1 === '1';
const pgDatabase = `xianfeng_tanstack_atomic_${process.pid}`;
const psql = (sql: string) =>
  execFileSync('psql', [pgServer!, '-Atc', sql], { stdio: 'pipe' });
if (pgServer) {
  psql(`create database ${pgDatabase}`);
  const url = new URL(pgServer);
  url.pathname = `/${pgDatabase}`;
  Object.assign(process.env, {
    DATABASE_PROVIDER: 'postgresql',
    DATABASE_URL: url.toString(),
  });
} else {
  Object.assign(process.env, {
    DATABASE_PROVIDER: 'sqlite',
    DATABASE_URL: `file:${directory}/test.db`,
  });
}
Object.assign(process.env, {
  AUTH_SECRET: 'isolated-atomic-test-secret-not-a-real-credential',
  NODE_ENV: 'test',
  VITE_APP_URL: 'http://localhost:3000',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    `--dialect=${pgServer ? 'postgresql' : 'sqlite'}`,
    `--schema=./src/config/db/schema.${pgServer ? 'postgres' : 'sqlite'}.ts`,
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);

let disposeD1: (() => Promise<void>) | undefined;
if (useD1) {
  // Copy the pushed SQLite schema into a throwaway local D1, then point the
  // app's D1 driver at it the way src/server.ts does on Workers.
  const { createClient } = await import('@libsql/client');
  const sqlite = createClient({ url: process.env.DATABASE_URL! });
  const ddl = (
    await sqlite.execute(
      "select sql from sqlite_master where sql is not null and name not like 'sqlite_%' and name not like '__drizzle%' order by type = 'index'"
    )
  ).rows.map((r) => String(r.sql));
  sqlite.close();
  const { getPlatformProxy } = await import('wrangler');
  const configPath = join(directory, 'wrangler.json');
  await writeFile(
    configPath,
    JSON.stringify({
      name: 'xianfeng-tanstack-atomic-test',
      compatibility_date: '2026-06-01',
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'xianfeng-tanstack-atomic-test',
          database_id: '00000000-0000-4000-8000-000000000001',
        },
      ],
    })
  );
  const proxy = await getPlatformProxy<{ DB: any }>({
    configPath,
    persist: { path: join(directory, 'd1') },
  });
  for (const statement of ddl) await proxy.env.DB.prepare(statement).run();
  (globalThis as any).__CF_ENV__ = proxy.env;
  process.env.DATABASE_PROVIDER = 'd1';
  disposeD1 = proxy.dispose;
}
const { db } = await import('../src/core/db');
const { atomic, AtomicGuardError, guard, setAtomicModeForTests } =
  await import('../src/core/db/atomic');
const schema = await import('@/config/db/schema');
const { settleCheckoutOrder, handleSubscriptionRenewal } =
  await import('../src/modules/payment/service');
const { grantForNewUser, consume, revoke, getBalance, planDeductForRefund } =
  await import('../src/modules/credits/service');
const {
  getAdminConfigs,
  getAllConfigs,
  getCustomConfigs,
  replaceCustomConfigs,
  saveConfigs,
  filterPublicConfigs,
} = await import('../src/modules/config/service');
const { assignPermissionsToRole, getRolePermissions } =
  await import('../src/modules/rbac/service');
const { permissionCodes } = await import('../src/server/admin/ceiling');
const { AITaskStatus, createTask, getTasks, updateTask } =
  await import('../src/modules/ai-tasks/service');
const {
  getModeratedTaskForUser,
  getModeratedTasksForUser,
  settleModeratedTask,
  submitModeratedTask,
} = await import('../src/server/ai-tasks/moderation');
const { redeemInviteCode } =
  await import('../src/modules/invite-codes/service');

// Concurrency scenarios need the backend's real locking: SQLite runs the batch
// path (as D1 does), Postgres the transaction path.
const MODES = [pgServer ? 'transaction' : 'batch'] as const;
let seq = 0;
const id = (p: string) => `${p}-${++seq}`;

before(async () => {
  // One row per insert: D1 caps bound parameters at 100 per statement.
  for (let i = 0; i < 40; i++)
    await db()
      .insert(schema.user)
      .values({ id: `u${i}`, name: `U${i}`, email: `u${i}@example.test` });
});
after(async () => {
  setAtomicModeForTests(undefined);
  await disposeD1?.();
  if (!pgServer && !useD1) db().$client.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  if (pgServer) {
    await (
      await import('../src/core/db')
    ).closeDb({
      database_provider: 'postgresql',
      database_url: process.env.DATABASE_URL!,
    } as any);
    psql(`drop database if exists ${pgDatabase} with (force)`);
  }
});

async function grantCredits(userId: string, credits: number) {
  await db()
    .insert(schema.credit)
    .values({
      id: id('c'),
      userId,
      transactionNo: id('t'),
      transactionType: 'grant',
      transactionScene: 'gift',
      credits,
      remainingCredits: credits,
      status: 'active',
    });
}
async function createdOrder(userId: string, creditsAmount = 100) {
  const orderNo = id('ORD');
  await db().insert(schema.order).values({
    id: orderNo,
    orderNo,
    userId,
    status: 'created',
    amount: 500,
    currency: 'usd',
    paymentProvider: 'stripe',
    paymentSessionId: orderNo,
    checkoutInfo: '{}',
    paymentType: 'one-time',
    creditsAmount,
  });
  const [row] = await db()
    .select()
    .from(schema.order)
    .where(eq(schema.order.orderNo, orderNo));
  return row;
}
const paid = (orderNo: string) => ({
  paymentStatus: 'paid',
  paymentInfo: { amount: 500, transactionId: `T-${orderNo}` },
  paymentResult: { id: orderNo },
});
const grantsFor = (orderNo: string) =>
  db()
    .select()
    .from(schema.credit)
    .where(
      and(
        eq(schema.credit.orderNo, orderNo),
        eq(schema.credit.transactionType, 'grant')
      )
    );

let user = 0;
for (const mode of MODES) {
  test(`[${mode}] role replacement batches permissions and rolls back if a later insert fails`, async () => {
    const roleId = id('role');
    await db().insert(schema.role).values({
      id: roleId,
      name: roleId,
      title: roleId,
      status: 'active',
    });
    const permissions = Array.from({ length: 105 }, () => id('p'));
    for (const pid of permissions) {
      await db().insert(schema.permission).values({
        id: pid,
        code: pid,
        resource: 'tests',
        action: 'read',
        title: pid,
      });
    }
    const current = async () =>
      (await getRolePermissions(roleId))
        .map((row: { permissionId: string }) => row.permissionId)
        .sort();
    await assignPermissionsToRole(roleId, [...permissions, permissions[0]], []);
    assert.deepEqual(await current(), [...permissions].sort());
    await assert.rejects(
      () => assignPermissionsToRole(roleId, [], permissions.slice(0, 104)),
      AtomicGuardError
    );
    await assert.rejects(
      () =>
        assignPermissionsToRole(
          roleId,
          [],
          [...permissions.slice(0, 104), 'missing-permission']
        ),
      AtomicGuardError
    );
    assert.deepEqual(await current(), [...permissions].sort());
    assert.deepEqual(
      (await permissionCodes(permissions)).sort(),
      [...permissions].sort()
    );
    await assert.rejects(() =>
      assignPermissionsToRole(roleId, [
        ...permissions.slice(0, 90),
        'missing-permission',
      ])
    );
    assert.deepEqual(await current(), [...permissions].sort());
    const left = permissions.slice(0, 51).sort();
    const right = permissions.slice(51).sort();
    const results = await Promise.allSettled([
      assignPermissionsToRole(roleId, left, permissions),
      assignPermissionsToRole(roleId, right, permissions),
    ]);
    assert.equal(
      results.filter((result) => result.status === 'fulfilled').length,
      1
    );
    assert(
      results.some(
        (result) =>
          result.status === 'rejected' &&
          result.reason instanceof AtomicGuardError
      )
    );
    const final = await current();
    assert(
      final.join(',') === left.join(',') || final.join(',') === right.join(',')
    );
  });

  test(`[${mode}] private config aliases are excluded from generic reads and writes`, async () => {
    const aliases = [
      'traffic_google_gsc_secret',
      'TRÁFFIC_GOOGLE_GA4_SECRET',
      'AUTH_SECRET ',
    ];
    for (const name of aliases)
      await db()
        .insert(schema.config)
        .values({ name, value: 'fixture-private' });
    await saveConfigs(
      Object.fromEntries(aliases.map((name) => [name, 'changed']))
    );
    for (const name of aliases) {
      assert.equal((await getAdminConfigs())[name], undefined);
      assert.equal((await getAllConfigs())[name] === 'fixture-private', false);
      assert.deepEqual(
        filterPublicConfigs({ [name]: 'fixture-private' }, [name]),
        {}
      );
      await assert.rejects(
        () => replaceCustomConfigs([{ key: name, value: 'changed' }]),
        /Reserved key/
      );
    }
    await replaceCustomConfigs([{ key: 'backport-fixture', value: 'value' }]);
    assert.deepEqual(await getCustomConfigs(), [
      { key: 'backport-fixture', value: 'value' },
    ]);
    for (const name of aliases) {
      const [row] = await db()
        .select()
        .from(schema.config)
        .where(eq(schema.config.name, name));
      assert.equal(row.value, 'fixture-private');
      await db().delete(schema.config).where(eq(schema.config.name, name));
    }
    await replaceCustomConfigs([]);
    assert.deepEqual(await getCustomConfigs(), []);
  });

  test(`[${mode}] refund spends its grant first, then earliest expiry and stable ties before permanent credits`, async () => {
    const owner = 'u39';
    const orderNo = id('refund-order');
    const now = Date.now();
    const rows = [
      {
        id: 'own-permanent',
        orderNo,
        expiresAt: null,
        createdAt: new Date(now),
      },
      {
        id: 'other-permanent',
        expiresAt: null,
        createdAt: new Date(now - 10_000),
      },
      {
        id: 'expiry-z',
        expiresAt: new Date(now + 86_400_000),
        createdAt: new Date(now),
      },
      {
        id: 'expiry-a',
        expiresAt: new Date(now + 86_400_000),
        createdAt: new Date(now),
      },
      {
        id: 'expiry-later',
        expiresAt: new Date(now + 172_800_000),
        createdAt: new Date(now - 10_000),
      },
    ];
    for (const row of rows) {
      await db()
        .insert(schema.credit)
        .values({
          ...row,
          userId: owner,
          transactionNo: id('refund-grant'),
          credits: 1,
          remainingCredits: 1,
          transactionType: 'grant',
          status: 'active',
        });
    }
    const deduction = await planDeductForRefund({
      userId: owner,
      orderNo,
      credits: 2,
    });
    await atomic(deduction.steps);
    for (const row of rows) {
      const [grant] = await db()
        .select()
        .from(schema.credit)
        .where(eq(schema.credit.id, row.id));
      assert.equal(
        grant.remainingCredits,
        ['own-permanent', 'expiry-a'].includes(row.id) ? 0 : 1,
        row.id
      );
    }
    await db().delete(schema.credit).where(eq(schema.credit.userId, owner));
  });

  test(`[${mode}] a failing statement rolls back every earlier one`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    const order = await createdOrder(u);
    const dupId = id('c');
    await grantCredits(u, 1);
    await db()
      .insert(schema.credit)
      .values({
        id: dupId,
        userId: u,
        transactionNo: id('t'),
        transactionType: 'grant',
        transactionScene: 'gift',
        credits: 1,
        remainingCredits: 1,
        status: 'active',
      });
    await assert.rejects(
      atomic((q) => [
        q
          .update(schema.order)
          .set({ status: 'paid' })
          .where(eq(schema.order.id, order.id)),
        q.insert(schema.credit).values({
          id: dupId,
          userId: u,
          transactionNo: id('t'),
          transactionType: 'grant',
          transactionScene: 'gift',
          credits: 1,
          remainingCredits: 1,
          status: 'active',
        }),
      ])
    );
    const [row] = await db()
      .select()
      .from(schema.order)
      .where(eq(schema.order.id, order.id));
    assert.equal(
      row.status,
      'created',
      'the update before the failure was rolled back'
    );
  });

  test(`[${mode}] a failing guard aborts with AtomicGuardError and writes nothing`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    const order = await createdOrder(u);
    await assert.rejects(
      atomic((q) => [
        q
          .update(schema.order)
          .set({ description: 'touched' })
          .where(eq(schema.order.id, order.id)),
        guard({
          table: schema.order,
          column: 'userId',
          where: eq(schema.order.id, order.id),
          require: eq(schema.order.status, 'paid'),
          message: 'not paid',
        }),
      ]),
      (e) => e instanceof AtomicGuardError && e.message === 'not paid'
    );
    const [row] = await db()
      .select()
      .from(schema.order)
      .where(eq(schema.order.id, order.id));
    assert.equal(row.description, null);
  });

  test(`[${mode}] concurrent settlements of one order grant exactly once`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    const order = await createdOrder(u);
    await Promise.all(
      Array.from({ length: 5 }, () =>
        settleCheckoutOrder(order, paid(order.orderNo), 'stripe')
      )
    );
    assert.equal((await grantsFor(order.orderNo)).length, 1);
    assert.equal(await getBalance(u), 100);
    const [row] = await db()
      .select()
      .from(schema.order)
      .where(eq(schema.order.id, order.id));
    assert.equal(row.status, 'paid');
  });

  test(`[${mode}] an order marked paid by other means is not granted again`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    const order = await createdOrder(u);
    await db()
      .update(schema.order)
      .set({ status: 'paid' })
      .where(eq(schema.order.id, order.id));
    await settleCheckoutOrder(order, paid(order.orderNo), 'stripe'); // stale read says "created"
    assert.equal((await grantsFor(order.orderNo)).length, 0);
  });

  test(`[${mode}] a paid order moved back to pending is never granted again`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    const order = await createdOrder(u);
    await settleCheckoutOrder(order, paid(order.orderNo), 'stripe');
    for (let i = 0; i < 2; i++) {
      // Whatever path resets the status (the reported exploit used the admin
      // order edit), a replayed notification must not grant again.
      await db()
        .update(schema.order)
        .set({ status: 'pending' })
        .where(eq(schema.order.id, order.id));
      const [stale] = await db()
        .select()
        .from(schema.order)
        .where(eq(schema.order.id, order.id));
      await settleCheckoutOrder(stale, paid(order.orderNo), 'stripe');
      await db()
        .update(schema.order)
        .set({ status: 'pending', paidAt: null })
        .where(eq(schema.order.id, order.id));
      const [wiped] = await db()
        .select()
        .from(schema.order)
        .where(eq(schema.order.id, order.id));
      await settleCheckoutOrder(wiped, paid(order.orderNo), 'stripe');
    }
    assert.equal((await grantsFor(order.orderNo)).length, 1);
    assert.equal(await getBalance(u), 100);
  });

  test(`[${mode}] concurrent consumes never overdraw and never half-charge`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    await grantCredits(u, 30);
    await grantCredits(u, 30);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => consume({ userId: u, credits: 25 }))
    );
    const ok = results.filter((r) => r.success).length;
    assert.equal(ok, 2, '60 credits cover two 25-credit charges');
    assert.equal(await getBalance(u), 60 - ok * 25);
    const records = await db()
      .select()
      .from(schema.credit)
      .where(
        and(
          eq(schema.credit.userId, u),
          eq(schema.credit.transactionType, 'consume')
        )
      );
    assert.equal(
      records.length,
      ok,
      'one record per successful charge, none for failures'
    );
  });

  test(`[${mode}] one charge can span more grants than D1's 100-parameter limit`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    for (let i = 0; i < 150; i++) await grantCredits(u, 1);
    assert.equal((await consume({ userId: u, credits: 140 })).success, true);
    assert.equal(await getBalance(u), 10);
  });

  test(`[${mode}] revoking twice restores once`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    await grantCredits(u, 50);
    const { consumedCredit } = await consume({ userId: u, credits: 20 });
    await Promise.all([
      revoke(consumedCredit!.id!),
      revoke(consumedCredit!.id!),
      revoke(consumedCredit!.id!),
    ]);
    assert.equal(await getBalance(u), 50);
  });

  test(`[${mode}] an AI task without enough credits leaves no task behind`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    await grantCredits(u, 10);
    await assert.rejects(
      createTask({
        userId: u,
        mediaType: 'image',
        provider: 'x',
        model: 'm',
        prompt: 'p',
        costCredits: 11,
      }),
      /Insufficient/
    );
    const task = await createTask({
      userId: u,
      mediaType: 'image',
      provider: 'x',
      model: 'm',
      prompt: 'p',
      costCredits: 10,
    });
    assert.equal(task.userId, u);
    assert.ok(task.creditId);
    assert.equal(task.taskInfo, null);
    assert.equal(await getBalance(u), 0);
    const tasks = await db()
      .select()
      .from(schema.aiTask)
      .where(eq(schema.aiTask.userId, u));
    assert.equal(tasks.length, 1);
  });

  test(`[${mode}] blocked prompts, images and incomplete verdicts leave no task or charge`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    await grantCredits(u, 10);
    const storage = {
      putPrivate: async () => assert.fail('unexpected private write'),
      getReadUrl: async () => assert.fail('unexpected URL signing'),
    };
    for (const verdicts of [
      ['block', 'allow'],
      ['allow', 'block'],
      ['allow'],
    ] as const) {
      const result = await submitModeratedTask(
        {
          storage,
          moderation: { review: async () => verdicts },
        },
        {
          userId: u,
          mediaType: 'image',
          provider: 'generator',
          model: 'model',
          prompt: 'prompt',
          referenceImages: [
            { mimeType: 'image/png', bytes: new Uint8Array([1]) },
          ],
          costCredits: 5,
          generate: async () => assert.fail('unexpected generation'),
        }
      );
      assert.equal(
        result.code,
        verdicts.length === 1 ? 'moderation_unavailable' : 'input_blocked'
      );
    }
    assert.equal(await getBalance(u), 10);
    assert.deepEqual(await getTasks({ userId: u }), []);
  });

  test(`[${mode}] only approved output is returned in detail and lists`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    const other = `u${user++}`;
    await grantCredits(u, 10);
    const image = {
      mimeType: 'image/png' as const,
      bytes: new Uint8Array([23]),
    };
    const saved = new Map<string, Uint8Array>();
    const storage = {
      async putPrivate(key: string, file: { bytes: Uint8Array }) {
        saved.set(key, file.bytes);
      },
      async getReadUrl(key: string) {
        assert.ok(saved.has(key));
        return 'https://assets.example.test/approved';
      },
    };

    const submitted = await submitModeratedTask(
      {
        storage,
        moderation: {
          async review(content, { phase }) {
            assert.deepEqual(content.texts, [
              phase === 'input' ? 'prompt' : 'generated',
            ]);
            assert.deepEqual(content.images[0].bytes, image.bytes);
            content.images[0].bytes[0] = 99;
            return ['allow', 'allow'];
          },
        },
      },
      {
        userId: u,
        mediaType: 'image',
        provider: 'generator',
        model: 'model',
        prompt: 'prompt',
        referenceImages: [image],
        costCredits: 5,
        async generate({ taskId, content }) {
          assert.deepEqual(content.images[0].bytes, image.bytes);
          assert.deepEqual(await getModeratedTaskForUser(storage, u, taskId), {
            taskId,
            status: 'processing',
          });
          return {
            status: 'success',
            content: { texts: ['generated'], images: [image] },
          };
        },
      }
    );
    assert.equal(submitted.code, 'accepted');
    const { taskId } = submitted;
    assert.deepEqual([...saved.values()], [image.bytes]);
    assert.equal(await getBalance(u), 5);
    assert.equal(
      await getModeratedTaskForUser(storage, other, taskId),
      undefined
    );

    const legacy = await createTask({
      userId: u,
      mediaType: 'text',
      provider: 'generator',
      model: 'model',
      prompt: 'prompt',
    });
    await updateTask({
      taskId: legacy.id,
      status: AITaskStatus.SUCCESS,
      taskResult: { raw: 'legacy output' },
    });
    const approved = {
      taskId,
      status: 'success',
      result: {
        texts: ['generated'],
        images: [
          {
            url: 'https://assets.example.test/approved',
            mimeType: 'image/png',
          },
        ],
      },
    };
    assert.deepEqual(
      await getModeratedTaskForUser(storage, u, taskId),
      approved
    );
    const listed = await getModeratedTasksForUser(storage, { userId: u });
    assert.deepEqual(
      listed.find((task) => task.taskId === taskId),
      approved
    );
    assert.deepEqual(
      listed.find((task) => task.taskId === legacy.id),
      {
        taskId: legacy.id,
        status: 'success',
      }
    );
  });

  test(`[${mode}] repeated callbacks block the batch and refund once`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    await grantCredits(u, 10);
    const storage = {
      putPrivate: async () => assert.fail('blocked output must not be stored'),
      getReadUrl: async () => assert.fail('blocked output must not be signed'),
    };
    let releaseReview!: () => void;
    const bothReviewing = new Promise<void>((resolve) => {
      releaseReview = resolve;
    });
    let reviews = 0;
    const deps: Parameters<typeof submitModeratedTask>[0] = {
      storage,
      moderation: {
        async review(_content, { phase }) {
          if (phase === 'input') return ['allow'];
          if (++reviews === 2) releaseReview();
          await bothReviewing;
          return ['allow', 'block'];
        },
      },
    };
    const submitted = await submitModeratedTask(deps, {
      userId: u,
      mediaType: 'image',
      provider: 'generator',
      model: 'model',
      prompt: 'prompt',
      costCredits: 6,
      generate: async () => ({
        status: 'processing',
        providerTaskId: 'job-41',
      }),
    });
    assert.equal(submitted.code, 'accepted');
    const { taskId } = submitted;
    assert.equal(await getBalance(u), 4);
    await assert.rejects(
      updateTask({
        taskId,
        status: AITaskStatus.SUCCESS,
        taskResult: 'raw output',
      }),
      /moderation workflow/
    );
    const callback = {
      taskId,
      provider: 'generator',
      providerTaskId: 'job-41',
      generation: {
        status: 'success',
        content: {
          texts: [],
          images: [
            { mimeType: 'image/png', bytes: new Uint8Array([1]) },
            { mimeType: 'image/png', bytes: new Uint8Array([2]) },
          ],
        },
      },
    } as const;
    await assert.rejects(
      settleModeratedTask(deps, {
        ...callback,
        providerTaskId: 'different-job',
      }),
      /does not match/
    );
    await Promise.all([
      settleModeratedTask(deps, callback),
      settleModeratedTask(deps, callback),
    ]);
    await settleModeratedTask(deps, callback);
    assert.equal(reviews, 2);
    assert.equal(await getBalance(u), 10);
    assert.deepEqual(await getModeratedTaskForUser(storage, u, taskId), {
      taskId,
      status: 'failed',
      failure: 'output_blocked',
    });
  });

  test(`[${mode}] output service failure is retried once then refunded`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    await grantCredits(u, 10);
    let outputReviews = 0;
    const storage = {
      putPrivate: async () =>
        assert.fail('unreviewed output must not be stored'),
      getReadUrl: async () =>
        assert.fail('unreviewed output must not be signed'),
    };
    const submitted = await submitModeratedTask(
      {
        storage,
        moderation: {
          async review(_content, { phase, signal }) {
            if (phase === 'input') return ['allow'];
            outputReviews++;
            if (outputReviews === 1) {
              return new Promise<readonly ['allow']>((resolve) => {
                signal.addEventListener('abort', () => resolve(['allow']), {
                  once: true,
                });
              });
            }
            throw new Error('provider unavailable');
          },
        },
      },
      {
        userId: u,
        mediaType: 'text',
        provider: 'generator',
        model: 'model',
        prompt: 'prompt',
        costCredits: 5,
        generate: async () => ({
          status: 'success',
          content: { texts: ['generated'], images: [] },
        }),
      }
    );
    assert.equal(submitted.code, 'accepted');
    assert.equal(outputReviews, 2);
    assert.equal(await getBalance(u), 10);
    assert.deepEqual(
      await getModeratedTaskForUser(storage, u, submitted.taskId),
      {
        taskId: submitted.taskId,
        status: 'failed',
        failure: 'moderation_unavailable',
      }
    );
  });

  test(`[${mode}] moderation defaults off and an off task stays off when settings are enabled`, async (t) => {
    setAtomicModeForTests(mode);
    t.after(async () => {
      await saveConfigs({ moderation_enabled: 'false' });
    });
    const u = `u${user++}`;
    const dependency = {
      storage: {
        putPrivate: async () => assert.fail('unexpected image result'),
        getReadUrl: async () => assert.fail('unexpected URL signing'),
      },
    };
    const originalFetch = globalThis.fetch;
    const moderationCalls: string[] = [];
    t.mock.method(
      globalThis,
      'fetch',
      async (url: URL | RequestInfo, init?: RequestInit) => {
        if (String(url) === 'https://api.openai.com/v1/moderations') {
          moderationCalls.push(String(url));
          return Response.json({ results: [{ flagged: false }] });
        }
        return originalFetch(url, init);
      }
    );
    const submission = await submitModeratedTask(dependency, {
      userId: u,
      mediaType: 'text',
      provider: 'generator',
      model: 'model',
      prompt: 'prompt',
      generate: async () => ({
        status: 'processing',
        providerTaskId: 'job-off',
      }),
    });
    assert.equal(submission.code, 'accepted');
    const { taskId } = submission;
    const [task] = await getTasks({ userId: u });
    assert.equal(JSON.parse(task.taskInfo!).moderation.policy, 'off');
    await saveConfigs({
      moderation_enabled: 'true',
      moderation_provider: 'openai',
      moderation_openai_api_key: 'test-openai-moderation-key',
    });
    await settleModeratedTask(dependency, {
      taskId,
      provider: 'generator',
      providerTaskId: 'job-off',
      generation: {
        status: 'success',
        content: { texts: ['generated'], images: [] },
      },
    });
    assert.deepEqual(moderationCalls, []);
    assert.deepEqual(
      await getModeratedTaskForUser(dependency.storage, u, taskId),
      {
        taskId,
        status: 'success',
        result: { texts: ['generated'], images: [] },
      }
    );
  });

  test(`[${mode}] enabled tasks use the saved provider for input and keep it for output after settings change`, async (t) => {
    setAtomicModeForTests(mode);
    t.after(async () => {
      await saveConfigs({ moderation_enabled: 'false' });
    });
    const u = `u${user++}`;
    await grantCredits(u, 10);
    await saveConfigs({
      moderation_enabled: 'true',
      moderation_provider: 'openai',
      moderation_openai_api_key: 'test-openai-moderation-key',
    });
    const configs = await getAdminConfigs();
    assert.ok(configs.moderation_openai_api_key);
    assert.notEqual(
      configs.moderation_openai_api_key,
      'test-openai-moderation-key'
    );
    const dependency = {
      storage: {
        putPrivate: async () =>
          assert.fail('blocked output must not be stored'),
        getReadUrl: async () =>
          assert.fail('blocked output must not be signed'),
      },
    };
    const originalFetch = globalThis.fetch;
    const checks: { host: string; key: string | null; text: string }[] = [];
    t.mock.method(
      globalThis,
      'fetch',
      async (url: URL | RequestInfo, init?: RequestInit) => {
        const address = String(url);
        if (!address.endsWith('/v1/moderations'))
          return originalFetch(url, init);
        const text = JSON.parse(String(init?.body)).input;
        checks.push({
          host: new URL(address).hostname,
          key: new Headers(init?.headers).get('authorization'),
          text,
        });
        return Response.json({ results: [{ flagged: text === 'generated' }] });
      }
    );
    const submission = await submitModeratedTask(dependency, {
      userId: u,
      mediaType: 'text',
      provider: 'generator',
      model: 'model',
      prompt: 'prompt',
      costCredits: 6,
      generate: async () => ({
        status: 'processing',
        providerTaskId: 'job-on',
      }),
    });
    assert.equal(submission.code, 'accepted');
    const { taskId } = submission;
    assert.equal(await getBalance(u), 4);
    await saveConfigs({
      moderation_enabled: 'false',
      moderation_provider: 'apimart',
      moderation_apimart_api_key: 'test-apimart-moderation-key',
    });
    await settleModeratedTask(dependency, {
      taskId,
      provider: 'generator',
      providerTaskId: 'job-on',
      generation: {
        status: 'success',
        content: { texts: ['generated'], images: [] },
      },
    });
    assert.deepEqual(checks, [
      {
        host: 'api.openai.com',
        key: 'Bearer test-openai-moderation-key',
        text: 'prompt',
      },
      {
        host: 'api.openai.com',
        key: 'Bearer test-openai-moderation-key',
        text: 'generated',
      },
    ]);
    assert.equal(await getBalance(u), 10);
    assert.deepEqual(
      await getModeratedTaskForUser(dependency.storage, u, taskId),
      {
        taskId,
        status: 'failed',
        failure: 'output_blocked',
      }
    );
  });

  test(`[${mode}] Waffo handles only input text and preserves the approval request ID`, async (t) => {
    setAtomicModeForTests(mode);
    t.after(async () => {
      await saveConfigs({ moderation_enabled: 'false' });
    });
    const u = `u${user++}`;
    await grantCredits(u, 10);
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const waffoSettings = {
      moderation_enabled: 'true',
      moderation_provider: 'waffo',
      moderation_waffo_merchant_id: 'test-waffo-merchant',
      moderation_waffo_private_key: privateKey,
    };
    await assert.rejects(
      saveConfigs({
        ...waffoSettings,
        moderation_secondary_provider: '',
      }),
      /images and generated outputs/
    );
    await saveConfigs({
      ...waffoSettings,
      moderation_secondary_provider: 'openai',
      moderation_openai_api_key: 'test-openai-moderation-key',
    });
    const dependency = {
      storage: {
        putPrivate: async () => assert.fail('unexpected image result'),
        getReadUrl: async () => assert.fail('unexpected URL signing'),
      },
    };
    const originalFetch = globalThis.fetch;
    const checks: string[] = [];
    t.mock.method(
      globalThis,
      'fetch',
      async (url: URL | RequestInfo, init?: RequestInit) => {
        const address = String(url);
        if (
          address === 'https://api.waffo.ai/v1/actions/verification/scan-prompt'
        ) {
          const { prompt } = JSON.parse(String(init?.body));
          checks.push(`waffo:${prompt}`);
          return Response.json({
            data: {
              action: prompt === 'hold for review' ? 'review' : 'allow',
              requestId: 'waffo-request-1',
            },
          });
        }
        if (address === 'https://api.openai.com/v1/moderations') {
          const { input } = JSON.parse(String(init?.body));
          checks.push(
            `openai:${typeof input === 'string' ? input : input[0].type}`
          );
          return Response.json({ results: [{ flagged: false }] });
        }
        return originalFetch(url, init);
      }
    );
    const input = {
      userId: u,
      mediaType: 'image',
      provider: 'generator',
      model: 'model',
      costCredits: 5,
    } as const;
    assert.deepEqual(
      await submitModeratedTask(dependency, {
        ...input,
        prompt: 'hold for review',
        generate: async () =>
          assert.fail('pending input must not start generation'),
      }),
      { code: 'moderation_pending' }
    );
    assert.equal(await getBalance(u), 10);
    assert.deepEqual(await getTasks({ userId: u }), []);
    const submission = await submitModeratedTask(dependency, {
      ...input,
      prompt: 'prompt',
      referenceImages: [{ mimeType: 'image/png', bytes: new Uint8Array([23]) }],
      generate: async () => ({
        status: 'success',
        content: { texts: ['generated'], images: [] },
      }),
    });
    assert.equal(submission.code, 'accepted');
    assert.deepEqual(checks, [
      'waffo:hold for review',
      'waffo:prompt',
      'openai:image_url',
      'openai:generated',
    ]);
    const [task] = await getTasks({ userId: u });
    assert.deepEqual(JSON.parse(task.taskInfo!).moderation.inputRequestIds, [
      'waffo-request-1',
    ]);
    assert.equal(await getBalance(u), 5);
  });

  test(`[${mode}] unreadable moderation settings prevent submission`, async (t) => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    await grantCredits(u, 10);
    const brokenRead = t.mock.method(db(), 'select', () => {
      throw new Error('database unavailable');
    });
    try {
      const result = await submitModeratedTask(
        {
          storage: {
            putPrivate: async () => assert.fail('unexpected private write'),
            getReadUrl: async () => assert.fail('unexpected URL signing'),
          },
        },
        {
          userId: u,
          mediaType: 'text',
          provider: 'generator',
          model: 'model',
          prompt: 'prompt',
          costCredits: 5,
          generate: async () =>
            assert.fail('settings must be read before generation'),
        }
      );
      assert.deepEqual(result, { code: 'moderation_unavailable' });
    } finally {
      brokenRead.mock.restore();
    }
    assert.equal(await getBalance(u), 10);
    assert.deepEqual(await getTasks({ userId: u }), []);
  });

  test(`[${mode}] concurrent renewals of one period create one order`, async () => {
    setAtomicModeForTests(mode);
    const u = `u${user++}`;
    const subscriptionNo = id('SUB');
    const subscriptionId = id('sub_provider');
    await db()
      .insert(schema.subscription)
      .values({
        id: subscriptionNo,
        subscriptionNo,
        userId: u,
        status: 'active',
        paymentProvider: 'stripe',
        subscriptionId,
        amount: 500,
        currency: 'usd',
        creditsAmount: 40,
        currentPeriodStart: new Date('2026-01-01'),
        currentPeriodEnd: new Date('2026-02-01'),
      });
    const session = {
      subscriptionId,
      paymentStatus: 'paid',
      subscriptionInfo: {
        currentPeriodStart: new Date('2026-02-01'),
        currentPeriodEnd: new Date('2026-03-01'),
      },
      paymentInfo: {},
      paymentResult: {},
    };
    await Promise.all(
      Array.from({ length: 4 }, () =>
        handleSubscriptionRenewal(session, 'stripe')
      )
    );
    const renewals = await db()
      .select()
      .from(schema.order)
      .where(
        and(
          eq(schema.order.subscriptionNo, subscriptionNo),
          eq(schema.order.paymentType, 'renew')
        )
      );
    assert.equal(renewals.length, 1);
    assert.equal(await getBalance(u), 40);
  });

  test(`[${mode}] an invite code can't be redeemed past maxUses`, async () => {
    setAtomicModeForTests(mode);
    const code = id('CODE');
    await db()
      .insert(schema.inviteCode)
      .values({ id: code, code, maxUses: 2, usedCount: 0, trialDays: 7 });
    const users = Array.from({ length: 5 }, () => `u${user++}`);
    const results = await Promise.all(
      users.map((userId) => redeemInviteCode({ userId, code }))
    );
    assert.equal(results.filter((r) => r.ok).length, 2);
    const [row] = await db()
      .select()
      .from(schema.inviteCode)
      .where(eq(schema.inviteCode.id, code));
    assert.equal(row.usedCount, 2);
  });
}

test('guest dashboard includes site and 105 campaign budgets without binding every id', async () => {
  const { GET } = await import('../src/server/admin/handlers/guest');
  const campaign = {
    name: 'history',
    status: 'ended',
    start: '2020-01-01T00:00:00.000Z',
    end: '2021-01-01T00:00:00.000Z',
    daily: false,
    n: 1,
    ip: 1,
    tools: [],
    models: [],
    specs: [],
    quantity: 1,
    dayCount: 10,
    budget: 10,
    dayBudget: 10,
    maxCost: 1,
    alert: 80,
  };
  const ids = Array.from({ length: 105 }, (_, i) => 'archive-' + i);
  for (let i = 0; i < ids.length; i += 15) {
    const slice = ids.slice(i, i + 15);
    await db()
      .insert(schema.promotionCampaign)
      .values(
        slice.map((id) => ({ id, revision: 1, data: JSON.stringify(campaign) }))
      );
    await db()
      .insert(schema.promotionBudget)
      .values(slice.map((id) => ({ id, spent: 1, held: 0 })));
  }
  await db()
    .insert(schema.promotionBudget)
    .values(
      ['site', 'archive-0:2020-01-01'].map((id) => ({ id, spent: 1, held: 0 }))
    );
  const body = await (await GET()).json();
  assert.deepEqual(
    body.data.budgets.map((b: { id: string }) => b.id).sort(),
    ['site', ...ids].sort()
  );
});

test('signup source falls back to the referrer host, preserving raw filters and distinct conversions', async () => {
  const { getFunnelReport } = await import('../src/modules/analytics/service');
  const add = async (
    key: string,
    referrer = '',
    utmSource = '',
    type = 'user'
  ) => {
    await db()
      .insert(schema.user)
      .values({
        id: key,
        name: key,
        email: key + '@example.test',
        country: 'ZZ',
        referrer,
        utmSource,
        type,
      });
  };
  await add('first-visit', 'https://www.google.com/search');
  await add('second-visit', 'http://www.google.com');
  await add('tagged', 'https://www.google.com', 'newsletter');
  await add('unknown');
  await add('robot', 'https://bot.test', '', 'api');
  // Guest purchases belong to the trial dashboard, never the signup cohort.
  await add('paid-guest', 'https://guest.test', 'guest-only', 'guest');
  const guestOrder = await createdOrder('paid-guest');
  await db()
    .update(schema.order)
    .set({ status: 'paid' })
    .where(eq(schema.order.id, guestOrder.id));
  await createdOrder('first-visit');
  const order = await createdOrder('first-visit');
  await db()
    .update(schema.order)
    .set({ status: 'paid' })
    .where(eq(schema.order.id, order.id));
  const report = (filters: Record<string, string> = {}) =>
    getFunnelReport({
      range: '7d',
      groupBy: 'source',
      filters: { country: 'ZZ', ...filters },
    });
  const result = await report();
  assert.deepEqual(result.totals, { signups: 4, checkouts: 1, paid: 1 });
  assert.deepEqual(result.rows[0], {
    value: 'www.google.com',
    signups: 2,
    checkouts: 1,
    paid: 1,
  });
  assert.ok(result.options.source.includes('newsletter'));
  assert.ok(!result.options.source.includes('guest-only'));
  assert.equal((await report({ source: 'guest-only' })).totals.paid, 0);
  assert.equal((await report({ source: 'newsletter' })).totals.signups, 1);
  assert.equal((await report({ source: '' })).totals.signups, 1);
  assert.equal(
    (await report({ source: 'www.google.com', utm_source: '' })).totals.signups,
    2
  );
  assert.equal((await report({ utm_source: '' })).totals.signups, 3);
});

test('rewards: verified owners, 100 concurrent retries, cap race and reversible spending', async () => {
  const { create, change, history, redeem, dashboard, list } =
    await import('@/modules/rewards/service');
  const { claimReward } = await import('@/server/rewards/claim');
  const { grant } = await import('@/modules/credits/service');
  const config = {
    kind: 'daily' as const,
    en: 'Test',
    zh: '测试',
    descriptionEn: '',
    descriptionZh: '',
    image: '',
    start: new Date(Date.now() - 60000).toISOString(),
    end: new Date(Date.now() + 86400000 * 5).toISOString(),
    offset: 480,
    amount: 1,
    dailyCap: 10,
    totalCap: 20,
    sort: 0,
    expiry: 'days' as const,
    days: 2,
    until: '',
  };
  const id = await create(config);
  await change(id, 1, 'publish');
  await assert.rejects(claimReward(id, 'u0'), /forbidden/);
  for (let i = 0; i < 102; i++)
    await db()
      .insert(schema.user)
      .values({
        id: 'reward' + i,
        name: 'R',
        email: 'reward' + i + '@example.test',
        emailVerified: true,
        type: i === 101 ? 'guest' : 'user',
      });
  await assert.rejects(claimReward(id, 'reward101'), /forbidden/);
  const race = await Promise.all(
    Array.from({ length: 100 }, () => claimReward(id, 'reward0'))
  );
  assert.equal(race.filter((r) => !r.repeated).length, 1);
  assert.equal(await getBalance('reward0'), 1);
  assert.equal((await history('reward0')).length, 1);
  assert.equal((await list('reward0')).offers[0].state, 'claimed');
  await change(id, 2, 'pause');
  await assert.rejects(claimReward(id, 'reward1'));
  await assert.rejects(change(id, 2, 'publish'));
  await change(id, 3, 'publish');
  await assert.rejects(
    redeem(id, 'reward1', () => ({
      creditId: 'bad',
      step: (q) => q.insert(schema.credit).values({ id: 'bad' }),
    }))
  );
  assert.equal((await history('reward1')).length, 0);
  assert.equal((await dashboard()).campaigns[0].issued, 1);
  const once = await create({ ...config, kind: 'once', totalCap: 10 });
  await change(once, 1, 'publish');
  const many = await Promise.allSettled(
    Array.from({ length: 100 }, (_, i) => claimReward(once, 'reward' + (i + 1)))
  );
  assert.equal(many.filter((r) => r.status === 'fulfilled').length, 10);
  assert.equal((await history(undefined, once)).length, 10);
  assert.equal(
    (await dashboard()).campaigns.find((r) => r.id === once)?.issued,
    10
  );
  await grant({ userId: 'reward0', credits: 2 });
  const spend = await consume({ userId: 'reward0', credits: 2 });
  assert.equal((await history('reward0'))[0].remaining, 0);
  assert.ok(spend.consumedCredit);
  await revoke(spend.consumedCredit.id);
  assert.equal((await history('reward0'))[0].remaining, 1);
  await change(id, 4, 'end');
  await assert.rejects(claimReward(id, 'reward1'));
});

test('signup retries share a unique grant without suppressing unrelated credits', async () => {
  const userId = id('new-user');
  await db()
    .insert(schema.user)
    .values({ id: userId, name: 'Signup', email: userId + '@example.test' });
  await grantCredits(userId, 3);
  const configs = {
    initial_credits_enabled: 'true',
    initial_credits_amount: '7',
    initial_credits_valid_days: '15',
  };
  const attempts = await Promise.all(
    Array.from({ length: 12 }, () => grantForNewUser({ userId, configs }))
  );
  assert.equal(attempts.filter(Boolean).length, 1);
  assert.equal(await getBalance(userId), 10);
});

test(
  'ticket header and messages roll back together on a later write failure',
  { skip: !!pgServer || useD1 },
  async () => {
    const { createTicket, addMessage, getTicketMessages } =
      await import('../src/modules/tickets/service');
    const input = { userId: 'u39', title: 'fixture', content: 'first' };
    const client = db().$client;
    await client.execute(
      "create trigger reject_message before insert on ticket_message begin select raise(abort,'fixture message failure'); end"
    );
    await assert.rejects(createTicket(input));
    assert.deepEqual(
      await db()
        .select()
        .from(schema.ticket)
        .where(eq(schema.ticket.userId, input.userId)),
      []
    );
    await client.execute('drop trigger reject_message');
    const ticket = await createTicket(input);
    await client.execute(
      "create trigger reject_reply before update on ticket begin select raise(abort,'fixture reply failure'); end"
    );
    const reply = {
      ticketId: ticket.id,
      userId: 'u38',
      role: 'admin' as const,
      content: 'response',
    };
    await assert.rejects(addMessage(reply));
    assert.equal((await getTicketMessages(ticket.id)).length, 1);
    await client.execute('drop trigger reject_reply');
    await addMessage(reply);
    assert.equal((await getTicketMessages(ticket.id)).length, 2);
  }
);

test('owner notices tolerate malformed JSON and match numeric top-level markers only', async () => {
  const { ownerTaskRows, readTaskNotice } =
    await import('../src/modules/ai-tasks/service');
  const userId = id('notice-user');
  await db()
    .insert(schema.user)
    .values({ id: userId, name: 'Notice', email: userId + '@example.test' });
  for (const [taskInfo, expected] of [
    ['{"taskNotice":1,', false],
    ['null', false],
    ['{"nested":{"taskNotice":1}}', false],
    ['{"taskNotice":true}', false],
    ['{"taskNotice":"1"}', false],
    ['{ "taskNotice" : 1 }', true],
  ] as const) {
    const task = await createTask({
      userId,
      mediaType: 'image',
      model: 'fixture',
      provider: 'fixture',
      prompt: 'fixture',
      moderated: true,
    });
    await db()
      .update(schema.aiTask)
      .set({ status: 'success', taskInfo })
      .where(eq(schema.aiTask.id, task.id));
    const inbox = await ownerTaskRows(userId, 'inbox');
    assert.equal(inbox.length, Number(expected));
    assert(!JSON.stringify(inbox).includes('taskInfo'));
    assert.equal(await readTaskNotice(userId, task.id), true);
    assert.equal((await ownerTaskRows(userId, 'inbox')).length, 0);
  }
});
