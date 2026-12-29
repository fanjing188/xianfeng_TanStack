import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import * as activity from '../src/lib/activity-admin';

const start = '2030-02-01T00:00:00.000Z';
const end = '2030-02-02T00:00:00.000Z';
const permanent = {
  initial_credits_enabled: 'true',
  initial_credits_amount: '7',
  initial_credits_valid_days: '15',
};
const timed = {
  ...permanent,
  initial_credits_start: start,
  initial_credits_end: end,
};

test('signup availability includes the start but excludes the end', () => {
  assert.equal(activity.signupActive(timed, Date.parse(start) - 1), false);
  assert.equal(activity.signupActive(timed, Date.parse(start)), true);
  assert.equal(activity.signupActive(timed, Date.parse(end) - 1), true);
  assert.equal(activity.signupActive(timed, Date.parse(end)), false);
  assert.equal(activity.signupActive(permanent, Date.parse(end)), true);
  assert.equal(
    activity.signupActive(
      { ...timed, initial_credits_enabled: 'false' },
      Date.parse(start)
    ),
    false
  );
});

test('incomplete, malformed and reversed UTC schedules are rejected and fail closed', () => {
  for (const [from, until] of [
    ['', end],
    [start, ''],
    [start, start],
    [end, start],
    ['2030-02-01T00:00', end],
    ['2030-02-01T00:00:00+01:00', end],
    ['2030-01-32T00:00:00Z', end],
    ['2030-02-01T00:00:00.0001Z', end],
  ]) {
    const config = activity.signupValues({
      ...timed,
      initial_credits_start: from,
      initial_credits_end: until,
    });
    assert.equal(activity.signupSchema.safeParse(config).success, false);
    assert.equal(activity.signupActive(config, Date.parse(start)), false);
  }
  assert.equal(
    activity.signupSchema.safeParse(activity.signupValues(timed)).success,
    true
  );
});

// A test-only in-memory SQLite fixture. No local application DB is opened.
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file::memory:',
  DATABASE_AUTH_TOKEN: '',
  NODE_ENV: 'test',
});
const { db } = await import('../src/core/db');
const { grantForNewUser, getHistory } =
  await import('../src/modules/credits/service');
const { getAllConfigs, getCustomConfigs, replaceCustomConfigs } =
  await import('../src/modules/config/service');
const { POST, GET } = await import('../src/server/admin/handlers/config');
const { policy } = await import('../src/server/guest/shared');

before(async () => {
  await db().$client.executeMultiple(`
    CREATE TABLE config (name TEXT NOT NULL UNIQUE, value TEXT);
    CREATE TABLE risk_rule (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE credit (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, user_email TEXT, order_no TEXT,
      subscription_no TEXT, transaction_no TEXT NOT NULL UNIQUE,
      transaction_type TEXT NOT NULL, transaction_scene TEXT, credits INTEGER NOT NULL,
      remaining_credits INTEGER NOT NULL, description TEXT, expires_at INTEGER,
      status TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER, consumed_detail TEXT,
      metadata TEXT
    );
  `);
});
after(() => db().$client.close());

test('the registration grant writes to the ledger only during the window', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(start) - 1 });
  await grantForNewUser({ userId: 'before', configs: timed });
  assert.deepEqual(await getHistory('before'), []);

  t.mock.timers.setTime(Date.parse(start));
  await grantForNewUser({ userId: 'during', configs: timed });
  const [credit] = await getHistory('during');
  assert.equal(credit.credits, 7);
  assert.equal(credit.transactionScene, 'gift');
  assert.ok(credit.expiresAt!.getTime() > Date.parse(end));

  t.mock.timers.setTime(Date.parse(end));
  await grantForNewUser({ userId: 'after', configs: timed });
  assert.deepEqual(await getHistory('after'), []);
  await grantForNewUser({ userId: 'permanent', configs: permanent });
  assert.equal((await getHistory('permanent'))[0].credits, 7);
});

test('concurrent and repeated signup hooks grant once per account', async () => {
  const input = { userId: 'signup-retry', configs: permanent };
  await Promise.all(Array.from({ length: 8 }, () => grantForNewUser(input)));
  await grantForNewUser({
    ...input,
    configs: { ...permanent, initial_credits_amount: '19' },
  });
  const grants = await getHistory(input.userId);
  assert.equal(grants.length, 1);
  assert.equal(grants[0].credits, 7);
  assert.equal(grants[0].remainingCredits, 7);
  await grantForNewUser({ ...input, userId: 'other-account' });
  assert.equal((await getHistory('other-account')).length, 1);
});

test('admin config saves the pair atomically and preserves guest policy', async () => {
  const ctx = (input?: Record<string, string>) => ({
    request: new Request(
      'http://localhost/api/admin/config',
      input && {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
    actor: { userId: 'test', permissions: ['*'] },
    params: {},
  });
  const { revision, ...guest } = await policy();
  await db().$client.execute({
    sql: 'INSERT INTO risk_rule (id, revision, data) VALUES (?, ?, ?)',
    args: ['site', revision + 1, JSON.stringify({ ...guest, submit: true })],
  });
  const save = async (input: Record<string, string>) =>
    (await POST(ctx(input))).json();
  assert.notEqual((await save({ ...timed, initial_credits_end: '' })).code, 0);
  assert.equal((await policy()).revision, revision + 1);
  assert.equal((await getAllConfigs()).initial_credits_start, undefined);
  assert.equal((await save(timed)).code, 0);
  const { data } = await (await GET(ctx())).json();
  assert.equal(data.initial_credits_start, start);
  assert.equal(data.initial_credits_end, end);
  assert.equal(data.initial_credits_amount, '7');

  const [changeStart, changeEnd] = await Promise.all([
    save({ initial_credits_start: '2030-02-01T18:00:00Z' }),
    save({ initial_credits_end: '2030-02-01T06:00:00Z' }),
  ]);
  assert.notEqual(changeStart.code, 0);
  assert.notEqual(changeEnd.code, 0);
  assert.equal((await policy()).revision, revision + 1);
  assert.equal((await policy()).submit, true);

  assert.equal(
    (
      await save({
        initial_credits_enabled: 'true',
        initial_credits_start: '',
        initial_credits_end: '',
      })
    ).code,
    0
  );
  const configs = await getAllConfigs();
  assert.equal(configs.initial_credits_start, '');
  assert.equal(configs.initial_credits_end, '');
  assert.deepEqual(await getCustomConfigs(), []);
  for (const key of ['initial_credits_start', 'initial_credits_end']) {
    await assert.rejects(
      replaceCustomConfigs([{ key, value: start }]),
      /reserved/i
    );
  }
});
