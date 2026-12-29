import assert from 'node:assert/strict';
import test from 'node:test';

import { isDashboardOnlyMessage } from '../paraglide.config';
import { loadAdminMessages, m } from '../src/core/i18n/admin-messages';
import { tDynamic } from '../src/core/i18n/dynamic';
import { overwriteGetLocale } from '../src/paraglide/runtime.js';

test('public bilingual credit, reward and landing messages survive catalog splitting', () => {
  for (const key of [
    'admin.credits.media_image',
    'admin.aiTools.tool.example',
    'ops.v5.publicVerify',
    'landing.faq.payment.answer',
  ])
    assert.equal(isDashboardOnlyMessage(key), false);
  for (const key of [
    'admin.logs.category.sync',
    'admin.settings.apply_draft',
    'ops.v2.guest_trial',
  ])
    assert.equal(isDashboardOnlyMessage(key), true);
  overwriteGetLocale(() => 'en');
  const english = tDynamic('ops.v5.publicVerify');
  overwriteGetLocale(() => 'zh');
  assert.notEqual(english, tDynamic('ops.v5.publicVerify'));
  assert.equal(tDynamic('constructor'), 'constructor');
});

test('dashboard functions captured before loading resolve on use, preserving explicit locales', async () => {
  const category = m['admin.logs.category.scheduled'] as () => string;
  const level = m['admin.logs.level.error'] as () => string;
  overwriteGetLocale(() => 'zh');
  await loadAdminMessages();
  assert.equal(category(), '定时任务');
  assert.equal(level(), '错误');
  const title = m['admin.logs.title'] as (
    inputs: object,
    options: { locale: string }
  ) => string;
  assert.equal(title({}, { locale: 'en' }), 'Log center');
  assert.equal(title({}, { locale: 'zh' }), '日志中心');
});
