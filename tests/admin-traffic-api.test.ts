import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as nodeTest } from 'node:test';

import { adminOperations } from '../src/lib/admin-operations';

// Keep the repository's node:test suite and the standalone Vitest check usable.
const { test = nodeTest } = globalThis as typeof globalThis & {
  test?: typeof nodeTest;
};
const permission = 'admin.analytics.traffic.read';
const operations = [
  {
    key: 'overview',
    valid: 'range=24h',
    invalid: [
      'range=60d',
      'view=growth&range=today&granularity=day',
      'range=90d',
      'unknown=1',
      'view=growth&range=90d&granularity=hour',
      'view=growth&range=7d&bucket=2000-01-01',
      'view=pages&group=/settings',
    ],
  },
  {
    key: 'bots',
    valid: 'range=30d',
    invalid: [
      'range=1h',
      'view=geo&range=today',
      'page=1',
      'view=timeline&range=90d',
      'view=geo&from=2026-01-01T00:10:00Z&to=2026-01-01T01:00:00Z',
      'view=edge&family=googlebot&range=24h',
    ],
  },
  {
    key: 'funnel',
    valid: 'range=7d&source=google&country=US&pathGroup=%2F',
    invalid: ['range=1d', 'source=' + 'x'.repeat(501)],
  },
  {
    key: 'samples',
    valid: 'range=7d&trafficClass=bot_ai&search=ClaudeBot&page=2&pageSize=10',
    invalid: [
      'trafficClass=bot_other',
      'page=0',
      'pageSize=101',
      'family=googlebot',
      'scope=crawlers&search=google',
      'scope=crawlers&asOf=2099-01-01T00:00:00Z',
    ],
  },
] as const;

for (const { key } of operations) {
  test(`registers the traffic ${key} GET operation and permission`, () => {
    const operation = adminOperations.find(
      (item) => item.name === `analytics_traffic_${key}`
    );
    assert.ok(operation);
    assert.equal(operation.method, 'GET');
    assert.equal(operation.readOnly, true);
    assert.equal(operation.path, `/api/admin/analytics/traffic/${key}`);
    assert.equal(operation.permission, permission);
    assert.ok(operation.schema.safeParse({}).success);
    assert.ok(operation.schema.safeParse({ range: 'today' }).success);
  });
}

test('traffic routes enforce auth, reject invalid input and allow permission holders', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'admin-traffic-'));
  let close: (() => void) | undefined;
  try {
    const database = 'file:' + join(dir, 'traffic.db');
    Object.assign(process.env, {
      DATABASE_PROVIDER: 'sqlite',
      DATABASE_URL: database,
      NODE_ENV: 'test',
      VITE_APP_URL: 'http://localhost:3000',
      AUTH_URL: 'http://localhost:3000',
      AUTH_SECRET: randomBytes(32).toString('hex'),
    });
    execFileSync(
      process.execPath,
      [
        'node_modules/drizzle-kit/bin.cjs',
        'push',
        '--dialect=sqlite',
        '--schema=./src/config/db/schema.sqlite.ts',
        '--url=' + database,
        '--force',
      ],
      { stdio: 'pipe' }
    );

    const { db } = await import('../src/core/db');
    const schema = await import('../src/config/db/schema');
    const { runAdminRoute } = await import('../src/server/admin/execute');
    const { createAgent, createAgentKey } =
      await import('../src/modules/admin-access/service');
    close = () => db().$client.close();

    async function agentWith(code: string) {
      await db()
        .insert(schema.role)
        .values({ id: code, name: code, title: code, status: 'active' });
      await db().insert(schema.permission).values({
        id: code,
        code,
        resource: 'analytics.traffic',
        action: 'read',
        title: code,
      });
      await db()
        .insert(schema.rolePermission)
        .values({ id: code, roleId: code, permissionId: code });
      const agent = await createAgent({
        name: code,
        roleIds: [code],
        operatorPermissions: ['*'],
      });
      const { token } = await createAgentKey({
        agentId: agent.id,
        name: 'local traffic test',
        expiresAt: new Date(Date.now() + 60_000),
      });
      return token;
    }
    const { capabilities } = await import('../src/product/capabilities');
    const allowed = await agentWith(permission);
    if (!capabilities.trafficAnalytics) {
      for (const { key, valid } of operations)
        assert.equal((await request(key, valid, allowed)).status, 404);
      return;
    }
    const partial = await agentWith('admin.payments.read');

    function request(key: string, query: string, token?: string) {
      return runAdminRoute(`analytics_traffic_${key}`, {
        request: new Request(
          `http://localhost:3000/api/admin/analytics/traffic/${key}?${query}`,
          {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          }
        ),
      });
    }

    for (const { key, valid, invalid } of operations) {
      assert.equal((await request(key, valid)).status, 401, key);
      assert.equal((await request(key, valid, partial)).status, 403, key);

      const response = await request(key, valid, allowed);
      assert.equal(response.status, 200, key);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const { code, data } = await response.json();
      assert.equal(code, 0, key);
      if (key === 'samples') {
        assert.equal(data.page, 2);
        assert.equal(data.pageSize, 10);
        assert.deepEqual(data.items, []);
      } else {
        assert.equal(data.range, new URLSearchParams(valid).get('range'));
        assert.ok(Number.isFinite(Date.parse(data.since)));
      }
      for (const query of invalid) {
        const rejected = await request(key, query, allowed);
        assert.equal(rejected.status, 400, `${key}: ${query}`);
      }
    }

    const reports = [
      ['overview', 'view=pages&group=/&range=24h'],
      ['overview', 'view=growth&range=90d&granularity=day'],
      ['overview', 'view=lifecycle&days=14'],
      ['bots', 'view=events&group=/'],
      ['bots', 'view=events&group=/privacy-policy'],
      ['bots', 'view=timeline&group=/'],
      ['bots', 'view=geo&range=90d'],
      ['samples', 'scope=crawlers&group=/&family=googlebot'],
    ] as const;
    for (const [key, query] of reports) {
      assert.equal((await request(key, query, partial)).status, 403, query);
      const response = await request(key, query, allowed);
      assert.equal(response.status, 200, query);
      assert.equal((await response.json()).code, 0, query);
    }
  } finally {
    close?.();
    await rm(dir, { recursive: true, force: true });
  }
});
