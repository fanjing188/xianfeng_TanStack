import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { authChannels } from '../src/core/auth/providers';

test('auth uses merged verification settings and refreshes enabled channels', async () => {
  Object.assign(process.env, {
    DATABASE_PROVIDER: 'sqlite',
    DATABASE_URL: 'file::memory:',
    AUTH_SECRET: randomBytes(32).toString('hex'),
    EMAIL_VERIFICATION_ENABLED: 'true',
    RESEND_API_KEY: 'test',
    RESEND_SENDER_EMAIL: 'sender@example.test',
  });
  const { db } = await import('../src/core/db');
  const { sql } = await import('drizzle-orm');
  await db().run(sql`CREATE TABLE config (name text unique, value text)`);
  const { getAllConfigs, saveConfigs } =
    await import('../src/modules/config/service');
  const { getAuth } = await import('../src/core/auth');
  const { projectPublicConfig } = await import('../src/server/public-config');
  const initial = await getAllConfigs();
  assert.equal(projectPublicConfig(initial).email_verification_enabled, 'true');
  const enabled = getAuth(initial);
  assert.equal(enabled.options.emailAndPassword.requireEmailVerification, true);
  assert.equal(getAuth({ ...initial }), enabled);
  await saveConfigs({ email_verification_enabled: 'false' });
  const overridden = await getAllConfigs();
  assert.equal(
    projectPublicConfig(overridden).email_verification_enabled,
    'false'
  );
  const disabled = getAuth(overridden);
  assert.notEqual(disabled, enabled);
  assert.equal(
    disabled.options.emailAndPassword.requireEmailVerification,
    false
  );
  const social = {
    ...overridden,
    google_client_id: 'id',
    google_client_secret: 'test',
    google_auth_enabled: 'true',
  };
  const oauth = getAuth(social);
  assert.notEqual(oauth, disabled);
  assert.ok(oauth.options.socialProviders.google);
  assert.equal(oauth.options.plugins.length, 0);
  const tap = getAuth({ ...social, google_one_tap_enabled: 'true' });
  assert.notEqual(tap, oauth);
  assert.equal(tap.options.plugins.length, 1);
  const off = getAuth({
    ...social,
    google_one_tap_enabled: 'true',
    google_auth_enabled: 'false',
  });
  assert.notEqual(off, tap);
  assert.equal(off.options.socialProviders.google, undefined);
  assert.equal(off.options.plugins.length, 0);
});

test('social sign-in requires opt-in and complete credentials, including One Tap', async () => {
  const { projectPublicConfig } = await import('../src/server/public-config');
  for (const provider of ['google', 'github']) {
    const enabled = provider + '_auth_enabled';
    const id = provider + '_client_id';
    const secret = provider + '_client_secret';
    const credentials = {
      [id]: ' id ',
      [secret]: ' private-test-value ',
      google_one_tap_enabled: 'true',
    };
    for (const overrides of [
      {},
      { [enabled]: 'false' },
      { [enabled]: 'true', [id]: ' ' },
      { [enabled]: 'true', [secret]: '' },
    ]) {
      const configs = { ...credentials, ...overrides };
      assert.deepEqual(authChannels(configs).socialProviders, {});
      const flags = projectPublicConfig(configs);
      assert.equal(flags[enabled], 'false');
      assert.equal(flags.google_one_tap_enabled, 'false');
      assert.equal(flags.google_client_id, undefined);
    }
    const active = { ...credentials, [enabled]: 'true' };
    const flags = projectPublicConfig(active);
    assert.equal(flags[enabled], 'true');
    assert.equal(flags.google_one_tap_enabled, String(provider === 'google'));
    assert.equal(
      flags.google_client_id,
      provider === 'google' ? 'id' : undefined
    );
    assert.equal(JSON.stringify(flags).includes('private-test-value'), false);
    assert.equal(
      authChannels({ ...active, google_one_tap_enabled: 'false' })
        .oneTapEnabled,
      false
    );
  }
});
