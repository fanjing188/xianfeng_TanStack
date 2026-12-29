import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sitePathAccess } from '@/product/access';
import { resolveCapabilities } from '@/product/capabilities';
import { rejectPublication } from '@/server/admin/handlers/posts';

import { matchPermission } from '@/core/auth/rbac';
import { closeDevResponse } from '@/core/runtime/dev-api';
import { adminOperations } from '@/lib/admin-operations';
import { focusDialogPanel } from '@/hooks/use-dialog-focus';

test('editorial access is opt-in, requires admin and never exposes guest posts', () => {
  const editorial = resolveCapabilities({
    preset: 'saas',
    overrides: { blog: false, adminPosts: true },
  });
  const closed = resolveCapabilities({
    preset: 'saas',
    overrides: { blog: false },
  });
  const blog = resolveCapabilities({ preset: 'saas' });
  assert.throws(
    () =>
      resolveCapabilities({
        preset: 'server',
        overrides: { adminPosts: true },
      }),
    /requires admin/
  );
  for (const section of ['posts', 'categories']) {
    for (const prefix of ['/admin/', '/api/admin/']) {
      const path = prefix + section;
      assert.equal(sitePathAccess(path, editorial), 'allowed');
      assert.equal(
        sitePathAccess(path, closed),
        prefix.startsWith('/api') ? 'api' : 'page'
      );
      assert.equal(sitePathAccess(path, blog), 'allowed');
    }
    const operations = adminOperations.filter(
      (op) => op.path === '/api/admin/' + section
    );
    assert.ok(operations.length >= 4);
    for (const op of operations)
      assert.equal(
        matchPermission(op.permission, ['admin.' + section + '.read']),
        op.method === 'GET'
      );
  }
  for (const path of [
    '/blog',
    '/blog/example',
    '/guest-post',
    '/settings/guest-posts',
    '/admin/guest-posts',
    '/api/admin/guest-posts',
    '/api/guest-posts',
  ]) {
    assert.equal(
      sitePathAccess(path, editorial),
      path.startsWith('/api') ? 'api' : 'page',
      path
    );
    assert.equal(sitePathAccess(path, blog), 'allowed', path);
  }
});
test('only a public blog can publish or queue a post', () => {
  for (const status of ['published', 'pending', 'archived', '']) {
    assert.equal(rejectPublication(status, false), true);
    assert.equal(rejectPublication(status, true), false);
  }
  for (const status of [undefined, 'draft'])
    assert.equal(rejectPublication(status, false), false);
});
test('delayed dialog focus never steals typing from the selected field', () => {
  const input = {};
  let calls = 0;
  const panel = {
    ownerDocument: { activeElement: input },
    contains: (node: unknown) => node === input,
    focus: (options: FocusOptions) => {
      assert.equal(options.preventScroll, true);
      calls++;
    },
  };
  assert.equal(focusDialogPanel(panel as unknown as HTMLDivElement), false);
  assert.equal(calls, 0);
  panel.ownerDocument.activeElement = {};
  assert.equal(focusDialogPanel(panel as unknown as HTMLDivElement), false);
  assert.equal(calls, 1);
  assert.equal(focusDialogPanel(null), false);
});
test('Vite closes only the local hop and preserves stream, errors and cookies', async () => {
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  headers.append('Set-Cookie', 'a=1; Path=/; HttpOnly');
  headers.append('Set-Cookie', 'b=2; Path=/; SameSite=Lax');
  const upstream = new Response('stream', {
    status: 409,
    statusText: 'Conflict',
    headers,
  });
  const response = closeDevResponse(upstream);
  assert.equal(response.body, upstream.body);
  assert.equal(response.status, 409);
  assert.equal(response.statusText, 'Conflict');
  assert.equal(response.headers.get('connection'), 'close');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(response.headers.getSetCookie(), headers.getSetCookie());
  assert.equal(await response.text(), 'stream');
  assert.equal(upstream.headers.has('connection'), false);
  assert.equal(
    closeDevResponse(new Response(null, { status: 204 })).body,
    null
  );
});
