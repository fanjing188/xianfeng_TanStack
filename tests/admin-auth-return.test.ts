import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ADMIN_RETURN_PARAM,
  authReturnHref,
  readAdminReturnPath,
  verifyEmailPath,
} from '../src/lib/redirect';

test('admin login and email verification preserve the full unlocalized return path', () => {
  const callbackUrl = '/ops-example/users/user-1?search=a%2Fb%26c%2Bd&page=2';
  const signInParams = new URLSearchParams({
    callbackUrl,
    [ADMIN_RETURN_PARAM]: '1',
  });
  const adminPath = readAdminReturnPath(signInParams);
  assert.equal(adminPath, callbackUrl);
  assert.equal(authReturnHref('/settings', adminPath), callbackUrl);

  const verifyHref = verifyEmailPath(
    'admin@example.invalid',
    callbackUrl,
    true
  );
  const verifyParams = new URL(verifyHref, 'https://site.example').searchParams;
  assert.equal(readAdminReturnPath(verifyParams), callbackUrl);
});

test('the admin return marker cannot bypass same-origin and auth-loop checks', () => {
  const params = new URLSearchParams({ [ADMIN_RETURN_PARAM]: '1' });
  for (const callbackUrl of [
    '//example.org/path',
    '/\\example.org/path',
    'https://example.org/path',
    '/foo/../sign-in',
    '/zh/sign-in',
  ]) {
    params.set('callbackUrl', callbackUrl);
    assert.equal(readAdminReturnPath(params), null, callbackUrl);
  }

  assert.equal(
    readAdminReturnPath(new URLSearchParams({ callbackUrl: '/admin' })),
    null
  );
});
