import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sitePathAccess } from '@/product/access';
import { resolveCapabilities } from '@/product/capabilities';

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
      '/operator/ai-tasks',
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
    '/admin/ai-tasks',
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
