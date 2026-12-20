import assert from 'node:assert/strict';
import { test } from 'node:test';

import { setAuthPageRobotsHeader } from '../src/lib/auth-page-indexing';
import { projectPublicConfig } from '../src/server/public-config';

test('only authentication pages opt out of indexing', () => {
  for (const prefix of ['', '/zh']) {
    for (const path of [
      'sign-in',
      'sign-up',
      'forgot-password',
      'reset-password',
      'verify-email',
      'sign-in/help',
      'pricing',
    ]) {
      const headers = new Headers();
      setAuthPageRobotsHeader(
        new URL('https://example.org' + prefix + '/' + path + '/?next=/'),
        headers
      );
      assert.equal(
        headers.get('X-Robots-Tag'),
        ['pricing', 'sign-in/help'].includes(path) ? null : 'noindex, nofollow'
      );
    }
  }
});

test('public configuration exposes only effective email capabilities', () => {
  for (const config of [
    {
      resend_api_key: 'private-test-value',
      resend_sender_email: 'sender@example.org',
    },
    {
      email_provider: 'cloudflare',
      cloudflare_email_api_token: 'private-test-value',
      cloudflare_email_account_id: 'test',
      cloudflare_email_sender_email: 'sender@example.org',
    },
  ] as Record<string, string>[]) {
    const enabled = projectPublicConfig({
      ...config,
      email_verification_enabled: 'true',
    });
    assert.equal(enabled.password_reset_enabled, 'true');
    assert.equal(enabled.email_verification_enabled, 'true');
    assert.equal(JSON.stringify(enabled).includes('private-test-value'), false);
    const disabled = projectPublicConfig({
      ...config,
      email_auth_enabled: 'false',
    });
    assert.equal(disabled.password_reset_enabled, 'false');
    assert.equal(disabled.email_verification_enabled, 'false');
    const incomplete = projectPublicConfig({
      ...config,
      resend_api_key: '',
      cloudflare_email_api_token: '',
      email_verification_enabled: 'true',
    });
    assert.equal(incomplete.password_reset_enabled, 'false');
    assert.equal(incomplete.email_verification_enabled, 'false');
  }
});
