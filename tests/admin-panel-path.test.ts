import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseAdminPanelPath } from '../src/config/admin-panel';
import {
  hasPathPrefix,
  isRetiredAdminPath,
  replacePathPrefix,
} from '../src/lib/admin-panel-path';

test('admin path defaults to /admin and rejects reserved or ambiguous paths', () => {
  assert.equal(parseAdminPanelPath(undefined), '/admin');
  assert.equal(parseAdminPanelPath('/ops-9c6f02'), '/ops-9c6f02');
  for (const path of [
    '',
    '/',
    '/api',
    '/assets',
    '/zh',
    '/settings',
    '/sign-in',
    '/blog',
    '/admin/tools',
    '/ops/',
    '/ops?x=1',
    '/ops#bookmark',
    '/o%70s',
    '//ops',
    '/OPS',
  ]) {
    assert.throws(() => parseAdminPanelPath(path), /ADMIN_PANEL_PATH/);
  }
});

test('admin routing matches complete segments and preserves deep-link search', () => {
  const panel = '/private-ops';
  assert.equal(hasPathPrefix('/private-ops-old', panel), false);
  assert.equal(isRetiredAdminPath('/admin/users/a', panel), true);
  assert.equal(isRetiredAdminPath('/zh/admin', panel), true);
  assert.equal(isRetiredAdminPath('/zh/private-ops/users', panel), true);
  assert.equal(isRetiredAdminPath('/api/admin/users', panel), false);
  assert.equal(isRetiredAdminPath('/admin/users/a', '/admin'), false);
  assert.equal(
    replacePathPrefix(
      new URL('https://example.test/private-ops/users/a?tab=payments#latest'),
      panel,
      '/admin'
    ).href,
    'https://example.test/admin/users/a?tab=payments#latest'
  );
});
