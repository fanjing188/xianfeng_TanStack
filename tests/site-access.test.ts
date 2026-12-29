import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveCapabilities } from '@/product/capabilities';

import { sitePathAccess } from '@/lib/site-access';

const light = resolveCapabilities({ preset: 'light' });
const server = resolveCapabilities({ preset: 'server' });
const legacy = resolveCapabilities({});
const saas = resolveCapabilities({ preset: 'saas' });

test('standalone presets leave public tool pages and discovery endpoints reachable', () => {
  for (const path of [
    '/',
    '/zh',
    '/tools/count',
    '/zh/tools/count',
    '/zh/privacy-policy',
    '/robots.txt',
    '/sitemap.xml',
    '/llms.txt',
    '/llms-full.txt',
    '/pricing-calculator',
    '/blogroll',
    '/settings-guide',
  ]) {
    assert.equal(sitePathAccess(path, light), 'allowed', path);
    assert.equal(sitePathAccess(path, server), 'allowed', path);
  }
});

test('standalone presets reject SaaS pages before their loaders run', () => {
  for (const path of [
    '/settings',
    '/zh/settings/credits',
    '/sign-in',
    '/zh/sign-up/',
    '/zh/verify-email',
    '/forgot-password',
    '/zh/reset-password',
    '/auth-callback',
    '/redeem-invite',
    '/pricing',
    '/zh/blog/example',
    '/zh/guest-post',
    '/admin',
    '/zh/admin/users',
    '/operator/users',
    '/zh/operator/tasks/',
  ]) {
    assert.equal(sitePathAccess(path, light, '/operator'), 'page', path);
    assert.equal(sitePathAccess(path, server, '/operator'), 'page', path);
  }
});

test('only the server preset enables the standalone tool API namespace', () => {
  assert.equal(sitePathAccess('/api/tools/count', server), 'allowed');
  assert.equal(sitePathAccess('/api/tools/count', light), 'api');

  for (const path of [
    '/api',
    '/api/auth/get-session',
    '/zh/api/auth/get-session',
    '/api/admin/agent/mcp',
    '/api/ai/run',
    '/api/config/public',
    '/api/user/info',
    '/api/user/credits',
    '/api/payment/notify/stripe',
    '/api/tickets',
    '/api/storage/upload-image',
    '/api/toolsmith',
    '/api/unknown',
    '/_serverFn/private-call',
  ]) {
    assert.equal(sitePathAccess(path, light), 'api', path);
    assert.equal(sitePathAccess(path, server), 'api', path);
  }
});

test('encoded, case-variant, and separator aliases cannot reach disabled features', () => {
  for (const path of [
    '/SIGN-IN',
    '/%73ettings/profile',
    '/zh//settings/profile',
    '/%7Ah%2fSettings/profile',
    '/zh%255c%2561dmin/users',
    '/%252fOperator/users',
    '/tool%2f..%2foperator/users',
  ]) {
    assert.equal(sitePathAccess(path, server, '/operator'), 'page', path);
  }

  for (const path of [
    '/API/AUTH/get-session',
    '/%61pi/auth/get-session',
    '/api%2fauth/get-session',
    '/zh//api/auth/get-session',
    '/api/tools/%2E%2E%2Fauth/get-session',
    '/api/auth/a%2f..%2f..%2ftools/count',
    '/api/tools/%00',
    '/%5fserverFn/check',
  ]) {
    assert.equal(sitePathAccess(path, server), 'api', path);
  }
});

test('full presets preserve the built-in SaaS surfaces and custom admin entry', () => {
  for (const flags of [legacy, saas]) {
    for (const path of [
      '/settings',
      '/zh/sign-in',
      '/zh/pricing',
      '/blog/example',
      '/operator/tasks',
      '/guest-post',
      '/redeem-invite',
      '/api/admin/users',
      '/api/config/public',
      '/api/auth/get-session',
      '/api/payment/notify/stripe',
      '/api/storage/upload-image',
      '/api/tools/count',
      '/_serverFn/analytics',
    ]) {
      assert.equal(sitePathAccess(path, flags, '/operator'), 'allowed', path);
    }
  }

  for (const path of [
    '/admin',
    '/zh/operator/users',
    '/Operator/users',
    '/%6fperator/users',
  ]) {
    assert.equal(sitePathAccess(path, legacy, '/operator'), 'page', path);
  }
  assert.equal(sitePathAccess('/admin/users', legacy), 'allowed');
});

test('explicit SaaS capability overrides protect their pages and API aliases', () => {
  const flags = resolveCapabilities({
    preset: 'saas',
    overrides: { billing: false, credits: false, tickets: false, ai: false },
  });

  for (const path of [
    '/settings/billing',
    '/pricing',
    '/zh/settings/credits',
    '/admin/subscriptions',
    '/admin/tickets',
    '/zh/guest-post',
  ]) {
    assert.equal(sitePathAccess(path, flags), 'page', path);
  }

  for (const path of [
    '/api/admin/orders/refund',
    '/api/admin/users/credits',
    '/api/admin/ai-tasks',
    '/api/user/subscriptions/current',
    '/api/user/credits',
    '/api/guest-posts/info',
    '/api/tickets',
  ]) {
    assert.equal(sitePathAccess(path, flags), 'api', path);
  }

  assert.equal(sitePathAccess('/api/admin/tasks', flags), 'allowed');
  assert.equal(sitePathAccess('/api/user/profile', flags), 'allowed');
  assert.equal(sitePathAccess('/settings/profile', flags), 'allowed');
});

test('the task center needs tasks, independently of AI, on standard and custom admin paths', () => {
  const tasksOnly = resolveCapabilities({
    preset: 'saas',
    overrides: { ai: false },
  });
  const noTasks = resolveCapabilities({
    preset: 'saas',
    overrides: { ai: false, tasks: false },
  });
  for (const [adminPath, flags] of [
    ['/admin', tasksOnly],
    ['/operator', tasksOnly],
  ] as const) {
    assert.equal(
      sitePathAccess(adminPath + '/tasks', flags, adminPath),
      'allowed'
    );
    assert.equal(
      sitePathAccess('/api/admin/tasks', flags, adminPath),
      'allowed'
    );
    assert.equal(sitePathAccess('/api/ai/tasks', flags, adminPath), 'api');
    assert.equal(
      sitePathAccess(adminPath + '/tasks', noTasks, adminPath),
      'page'
    );
    assert.equal(sitePathAccess('/api/admin/tasks', noTasks, adminPath), 'api');
    for (const profile of [legacy, saas, flags, noTasks]) {
      assert.equal(
        sitePathAccess(adminPath + '/ai-tasks', profile, adminPath),
        'page'
      );
      assert.equal(
        sitePathAccess('/api/admin/ai-tasks', profile, adminPath),
        'api'
      );
    }
  }
});

test('private guest input requires auth capability independently of object storage', () => {
  const noStorage = resolveCapabilities({
    preset: 'saas',
    overrides: { storage: false },
  });
  assert.equal(
    sitePathAccess('/api/storage/guest-input', noStorage),
    'allowed'
  );
  assert.equal(sitePathAccess('/api/storage/upload', noStorage), 'api');
  assert.equal(
    sitePathAccess('/api/storage/guest-input-other', noStorage),
    'api'
  );
  assert.equal(sitePathAccess('/api/storage/guest-input', server), 'api');
});

test('Agent, MCP and HTTP share the same feature gates before privileged work', async () => {
  const { adminOperations } = await import('../src/lib/admin-operations');
  const { operationEnabled, requireOperationEnabled, providerTestEnabled } =
    await import('../src/server/admin/operation-access');
  const restricted = resolveCapabilities({
    preset: 'saas',
    overrides: {
      billing: false,
      credits: false,
      tickets: false,
      ai: false,
      storage: false,
      blog: false,
    },
  });
  for (const operation of adminOperations) {
    assert.equal(
      operationEnabled(operation, legacy),
      !operation.path.startsWith('/api/admin/analytics/traffic/') &&
        !operation.path.startsWith('/api/admin/ops/'),
      operation.name
    );
    assert(
      operationEnabled(operation, {
        ...legacy,
        siteOps: true,
        trafficAnalytics: true,
        googleTrafficSync: true,
      }),
      operation.name
    );
    assert(!operationEnabled(operation, server), operation.name);
    assert.equal(
      operationEnabled(operation, restricted),
      sitePathAccess(operation.path, restricted) === 'allowed'
    );
  }
  for (const name of [
    'orders_refund',
    'credits_adjust',
    'posts_create',
    'guest_posts_review',
    'tickets_reply',
    'subscriptions_list',
  ]) {
    const operation = adminOperations.find((o) => o.name === name)!;
    assert.throws(() => requireOperationEnabled(operation, restricted), {
      status: 404,
    });
  }
  for (const group of ['paypal', 'r2', 'apimart', 'moderation'])
    assert.equal(providerTestEnabled(group, restricted), false);
  assert(providerTestEnabled('resend', restricted));
  assert(
    operationEnabled(
      adminOperations.find((o) => o.name === 'users_list')!,
      restricted
    )
  );
});

test('remote MCP is independent of admin and expands dependencies only when requested', () => {
  const off = resolveCapabilities({ use: ['admin'] });
  const on = resolveCapabilities({ use: ['adminMcp'] });
  assert(on.admin && on.auth && on.serverApi && on.database && !on.billing);
  assert.equal(sitePathAccess('/api/admin/users', off), 'allowed');
  for (const path of [
    '/api/admin/agent/mcp',
    '/zh/API/admin/agent/%6dcp/',
    '/api/admin//agent/mcp',
  ]) {
    assert.equal(sitePathAccess(path, off), 'api');
    assert.equal(sitePathAccess(path, on), 'allowed');
    assert.equal(
      sitePathAccess(
        path,
        resolveCapabilities({
          preset: 'legacy',
          overrides: { adminMcp: false },
        })
      ),
      'api'
    );
  }
  assert(legacy.adminMcp && saas.adminMcp);
  assert.equal(resolveCapabilities({ use: [] }).legacy, false);
  assert.throws(() => resolveCapabilities({ use: ['constructor'] }));
  assert.throws(() => resolveCapabilities({ use: [], preset: 'legacy' }));
  assert.throws(() =>
    resolveCapabilities({ preset: 'light', overrides: { adminMcp: true } })
  );
});

test('site operations are opt-in for HTTP aliases and custom admin paths', () => {
  const enabled = resolveCapabilities({
    preset: 'saas',
    overrides: { siteOps: true },
  });
  for (const path of [
    '/api/admin/ops/read',
    '/zh/api/admin/%6Fps/onboarding',
  ]) {
    assert.equal(sitePathAccess(path, legacy), 'api');
    assert.equal(sitePathAccess(path, enabled), 'allowed');
  }
  assert.equal(sitePathAccess('/private/ops', legacy, '/private'), 'page');
  assert.equal(sitePathAccess('/private/ops', enabled, '/private'), 'allowed');
});
