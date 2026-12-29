import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { matchPermission } from '../src/core/auth/rbac';
import { blocked, decide, type Progress } from '../src/lib/site-ops';
import { resolveCapabilities } from '../src/product/capabilities';

test('launch dependencies, skip, restore and archive', () => {
  const start: Progress = { steps: {}, history: [] };
  assert.equal(blocked(start, 'deploy'), 'brand');
  assert.throws(() =>
    decide(start, { revision: 0, step: 'deploy', action: 'done' })
  );
  assert.throws(() =>
    decide(start, { revision: 0, step: 'brand', action: 'skip' })
  );
  const brand = decide(start, { revision: 0, step: 'brand', action: 'done' });
  const skip = decide(brand, { revision: 1, step: 'login', action: 'skip' });
  assert.equal(blocked(skip, 'deploy'), 'mail');
  const restored = decide(skip, {
    revision: 2,
    step: 'login',
    action: 'restore',
  });
  assert.equal(blocked(restored, 'diagnose'), 'login');
  assert.equal(restored.history.length, 3);
});
test('disabled by default and no wildcard after permission revocation', () => {
  for (const preset of ['legacy', 'saas', 'light', 'server'])
    assert.equal(resolveCapabilities({ preset }).siteOps, false);
  assert.throws(() =>
    resolveCapabilities({ preset: 'light', overrides: { siteOps: true } })
  );
  const write = 'admin.ops.onboarding.write';
  const codes = [
    'admin.ops.onboarding.read',
    'admin.ops.*',
    'admin.*',
    '*',
    write,
  ];
  assert.equal(matchPermission(write, codes), true);
  codes.pop();
  assert.equal(matchPermission(write, codes), false);
  assert.equal(matchPermission('admin.ops.read', codes), false);
});
test('one writer wins when two sessions submit the same revision', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ops-lock-'));
  const url = 'file:' + join(root, 'fixture.db');
  process.env.DATABASE_URL = url;
  process.env.DATABASE_PROVIDER = 'sqlite';
  const client = createClient({ url });
  t.after(() => {
    client.close();
    rmSync(root, { recursive: true, force: true });
  });
  await client.execute(readFileSync('drizzle/site-ops/001.sqlite.sql', 'utf8'));
  const { saveState, readState } =
    await import('../src/modules/site-ops/service');
  for (const revision of [0, 1]) {
    const attempts = await Promise.allSettled(
      [1, 2].map((i) => saveState('onboarding', revision, { i }))
    );
    assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
    assert.equal((await readState('onboarding'))?.revision, revision + 1);
  }
});
