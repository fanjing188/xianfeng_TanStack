import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';

import {
  matchPermission,
  TRAFFIC_GOOGLE_SYNC_PERMISSION,
} from '../src/core/auth/rbac';
import { beyondCeiling } from '../src/server/admin/ceiling';

const exec = promisify(execFile);
const flag = '--grant-to-super-admin';

async function fixture(t: TestContext) {
  const fixtureRoot = join(process.cwd(), '.verify', 'google-sync');
  await mkdir(fixtureRoot, { recursive: true });
  const directory = await mkdtemp(join(fixtureRoot, 'rbac-sync-'));
  const path = join(directory, 'rbac.db');
  const db = new DatabaseSync(path);
  t.after(async () => {
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  db.exec(`
    CREATE TABLE role (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
      description TEXT, status TEXT NOT NULL, sort INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT 0 NOT NULL, updated_at INTEGER DEFAULT 0 NOT NULL);
    CREATE TABLE permission (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL,
      resource TEXT NOT NULL, action TEXT NOT NULL, title TEXT NOT NULL, description TEXT,
      created_at INTEGER DEFAULT 0 NOT NULL, updated_at INTEGER DEFAULT 0 NOT NULL);
    CREATE TABLE role_permission (id TEXT PRIMARY KEY, role_id TEXT NOT NULL REFERENCES role(id),
      permission_id TEXT NOT NULL REFERENCES permission(id), deleted_at INTEGER,
      created_at INTEGER DEFAULT 0 NOT NULL, updated_at INTEGER DEFAULT 0 NOT NULL);
  `);
  const init = () =>
    exec(process.execPath, ['--import', 'tsx', 'scripts/init-rbac.ts'], {
      env: {
        PATH: process.env.PATH,
        DATABASE_PROVIDER: 'sqlite',
        DATABASE_URL: `file:${path}`,
      },
    });
  const bootstrap = (args: string[] = [flag], databaseUrl = `file:${path}`) =>
    new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', 'scripts/bootstrap-google-sync.ts', ...args],
        {
          // A regression that waits indefinitely must fail the lock tests.
          timeout: 15_000,
          env: {
            PATH: process.env.PATH,
            DATABASE_PROVIDER: 'sqlite',
            DATABASE_URL: databaseUrl,
          },
        }
      );
      let output = '';
      child.stdout.on('data', (data) => {
        output += data;
      });
      child.stderr.on('data', (data) => {
        output += data;
      });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, output }));
    });
  const codes = (name: string) =>
    db
      .prepare(
        `
    SELECT p.code FROM role_permission rp JOIN role r ON r.id = rp.role_id
      JOIN permission p ON p.id = rp.permission_id WHERE r.name = ? ORDER BY p.code
  `
      )
      .all(name)
      .map((row) => String(row.code));
  return { db, init, bootstrap, codes, path };
}

test('site owner can bootstrap existing wildcard-only RBAC without resetting custom grants', async (t) => {
  const { db, bootstrap, codes } = await fixture(t);
  db.exec(`
    INSERT INTO role (id, name, title, status) VALUES
      ('owner', 'super_admin', 'Super', 'active'), ('custom', 'custom', 'Custom', 'active');
    INSERT INTO permission (id, code, resource, action, title) VALUES
      ('all', '*', 'all', 'all', 'All'), ('read', 'admin.analytics.traffic.read', 'analytics.traffic', 'read', 'Traffic');
    INSERT INTO role_permission (id, role_id, permission_id) VALUES
      ('wildcard', 'owner', 'all'), ('custom-read', 'custom', 'read');
  `);
  const canDelegate = () =>
    beyondCeiling(
      { userId: 'fixture-owner', permissions: codes('super_admin') },
      [TRAFFIC_GOOGLE_SYNC_PERMISSION]
    );
  assert.equal(canDelegate()?.status, 403);
  const result = await bootstrap();
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(codes('super_admin'), ['*', TRAFFIC_GOOGLE_SYNC_PERMISSION]);
  assert.equal(canDelegate(), null);
  assert.deepEqual(codes('custom'), ['admin.analytics.traffic.read']);
  assert.equal(db.prepare('SELECT count(*) AS n FROM permission').get()?.n, 3);
});

test('new RBAC seeds do not grant sync until the separate owner opt-in', async (t) => {
  const { db, init, bootstrap, codes } = await fixture(t);
  await init();
  assert.deepEqual(codes('super_admin'), ['*']);
  const sql = db.prepare('SELECT id FROM permission WHERE code = ?');
  const definition = sql.get(TRAFFIC_GOOGLE_SYNC_PERMISSION);
  assert.ok(definition);

  const result = await bootstrap();
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(codes('super_admin'), ['*', TRAFFIC_GOOGLE_SYNC_PERMISSION]);
  assert.deepEqual(sql.get(TRAFFIC_GOOGLE_SYNC_PERMISSION), definition);
  for (const name of ['admin', 'editor', 'viewer']) {
    assert.equal(
      matchPermission(TRAFFIC_GOOGLE_SYNC_PERMISSION, codes(name)),
      false
    );
  }

  const repeat = await bootstrap();
  assert.equal(repeat.code, 0, repeat.output);
  assert.match(repeat.output, /already holds/);
  assert.deepEqual(codes('super_admin'), ['*', TRAFFIC_GOOGLE_SYNC_PERMISSION]);
});

test('invalid opt-ins and missing explicit database target cannot mutate RBAC', async (t) => {
  const { init, bootstrap, codes } = await fixture(t);
  await init();
  for (const args of [
    [],
    ['--grant-to-super-admin=false'],
    [flag, '--role=admin'],
  ]) {
    const result = await bootstrap(args);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /Usage/);
  }
  const result = await bootstrap([flag], '');
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /Set DATABASE_URL/);
  assert.deepEqual(codes('super_admin'), ['*']);
});

test('bootstrap does not create or reactivate the owner role', async (t) => {
  const { db, bootstrap, codes } = await fixture(t);
  for (const status of [undefined, 'disabled']) {
    if (status) {
      db.prepare(
        'INSERT INTO role (id, name, title, status) VALUES (?, ?, ?, ?)'
      ).run('owner', 'super_admin', 'Super', status);
    }
    const result = await bootstrap();
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /active super_admin role is required/);
    assert.deepEqual(codes('super_admin'), []);
    assert.equal(
      db.prepare('SELECT count(*) AS n FROM permission').get()?.n,
      0
    );
  }
});

test('failed role grant rolls back a newly defined permission', async (t) => {
  const { db, bootstrap } = await fixture(t);
  db.exec(`
    INSERT INTO role (id, name, title, status) VALUES ('owner', 'super_admin', 'Super', 'active');
    CREATE TRIGGER forbid_grant BEFORE INSERT ON role_permission BEGIN SELECT RAISE(ABORT, 'test'); END;
  `);
  const result = await bootstrap();
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /bootstrap failed/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM permission').get()?.n, 0);
});

test('concurrent bootstrap invocations create exactly one owner grant', async (t) => {
  const { db, bootstrap, codes } = await fixture(t);
  db.exec(
    `INSERT INTO role (id, name, title, status) VALUES ('owner', 'super_admin', 'Super', 'active')`
  );
  const results = await Promise.all([bootstrap(), bootstrap()]);
  for (const result of results) assert.equal(result.code, 0, result.output);
  assert.deepEqual(codes('super_admin'), [TRAFFIC_GOOGLE_SYNC_PERMISSION]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM permission').get()?.n, 1);
});

function holdOwnerReadLock(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = DELETE;
    INSERT INTO role (id, name, title, status) VALUES ('owner', 'super_admin', 'Super', 'active');
    BEGIN;
    SELECT * FROM role;
  `);
}

test('concurrent bootstrap waits for a SQLite reader at commit', async (t) => {
  const { db, bootstrap, codes, path } = await fixture(t);
  holdOwnerReadLock(db);
  let finished = false;
  const pending = Promise.all([bootstrap(), bootstrap()]).finally(() => {
    finished = true;
  });
  // Hold the read lock until a writer has changed pages. Synchronize on the
  // rollback journal instead of guessing how long the CLI takes to start.
  try {
    while (!finished && !existsSync(path + '-journal')) await delay(5);
    // Keep the reader through COMMIT, beyond a brief scheduler delay.
    if (!finished) await delay(380);
  } finally {
    db.exec('ROLLBACK');
  }
  const results = await pending;
  for (const result of results) assert.equal(result.code, 0, result.output);
  assert.equal(results.filter((r) => r.output.includes('Granted ')).length, 1);
  assert.equal(
    results.filter((r) => r.output.includes('already holds')).length,
    1
  );
  assert.deepEqual(codes('super_admin'), [TRAFFIC_GOOGLE_SYNC_PERMISSION]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM permission').get()?.n, 1);
});

test('a persistent SQLite reader blocks the grant without leaving a partial permission', async (t) => {
  const { db, bootstrap, codes, path } = await fixture(t);
  holdOwnerReadLock(db);
  try {
    const result = await bootstrap();
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /bootstrap failed/);
    assert.ok(!result.output.includes(path));
  } finally {
    db.exec('ROLLBACK');
  }
  assert.deepEqual(codes('super_admin'), []);
  assert.equal(db.prepare('SELECT count(*) AS n FROM permission').get()?.n, 0);
  assert.equal(
    db.prepare('SELECT count(*) AS n FROM role_permission').get()?.n,
    0
  );
});
