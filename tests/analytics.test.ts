import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clarityEvents } from '../src/config/analytics';
import {
  clarityAllowed,
  startClarity,
  stopClarity,
  trackAnalyticsEvent,
} from '../src/lib/analytics';
import { parseCookieConsent } from '../src/lib/cookie-consent';
import { safeEmbedSetting } from '../src/lib/embed-ids';

test('Analytics validates project, consent version and production URL', () => {
  for (const id of ['', 'abc/123', 'x?email', '<script>', 'a'.repeat(33)]) {
    assert.equal(safeEmbedSetting('clarity_project_id', id), '');
  }
  assert.equal(safeEmbedSetting('clarity_project_id', ' test123 '), 'test123');
  assert.equal(parseCookieConsent('accepted'), 'accepted');
  assert.equal(parseCookieConsent('accepted', true), null);
  assert.equal(parseCookieConsent('accepted-v2', true), 'accepted');
  assert.equal(parseCookieConsent('rejected', true), 'rejected');
  const site = 'https://example.test';
  assert.equal(clarityAllowed(new URL(site), site, ''), true);
  for (const url of [
    'http://localhost',
    'https://preview.example.test',
    site + '/?token=x',
    site + '/#private',
  ]) {
    assert.equal(clarityAllowed(new URL(url), site, ''), false);
  }
  assert.equal(
    clarityAllowed(new URL(site), site, site + '/auth?token=x'),
    false
  );
});

test('shared dispatch loads once, strips GA payloads, works without GA and revokes', (t) => {
  const scripts: { src: string }[] = [];
  const ga: unknown[][] = [];
  let reloads = 0;
  const browser = {
    location: { reload: () => reloads++ },
    clarity: undefined as undefined | { q: unknown[][] },
    gtag: undefined as undefined | ((...args: unknown[]) => void),
  };
  Object.assign(globalThis, {
    window: browser,
    document: {
      createElement: () => ({}),
      head: { append: (s: { src: string }) => scripts.push(s) },
    },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  });
  assert.equal(startClarity('bad/id'), false);
  assert.equal(startClarity('test123'), true);
  assert.equal(startClarity('test123'), true);
  assert.deepEqual(
    scripts.map((s) => s.src),
    ['https://www.clarity.ms/tag/test123']
  );
  const event = [...clarityEvents][0]!;
  const params = () => ({ transaction_id: 'private' });
  trackAnalyticsEvent(event, params);
  browser.gtag = (...args) => ga.push(args);
  trackAnalyticsEvent('purchase', params);
  assert.deepEqual(ga, [['event', 'purchase', params()]]);
  stopClarity();
  trackAnalyticsEvent(event, params);
  assert.equal(reloads, 1);
  assert.deepEqual(browser.clarity?.q, [
    ['consentv2', { analytics_Storage: 'granted', ad_Storage: 'denied' }],
    ['event', event],
    ['consentv2', { analytics_Storage: 'denied', ad_Storage: 'denied' }],
  ]);
});

test('Clarity joins the existing Analytics tab and defaults off', async () => {
  const { getSettings, getSettingGroups } =
    await import('../src/modules/config/settings');
  assert.equal(
    getSettingGroups().find((g) => g.name === 'clarity')?.tab,
    'analytics'
  );
  const fields = getSettings().filter((f) => f.group === 'clarity');
  assert.deepEqual(
    fields.map((f) => [f.name, f.type, f.tab]),
    [
      ['clarity_enabled', 'switch', 'analytics'],
      ['clarity_project_id', 'text', 'analytics'],
    ]
  );
  assert.notEqual(fields[0]?.defaultValue, 'true');
});

test('recording is limited to reviewed public routes', async () => {
  const { clarityPage } = await import('../src/config/clarity');
  assert.ok(clarityPage('/'));
  for (const path of [
    '/settings',
    '/settings/guest',
    '/admin',
    '/sign-in',
    '/checkout',
    '/unknown',
  ])
    assert.equal(clarityPage(path), undefined);
});

test('Clarity keeps unknown DOM private and allows only reviewed public sections', async () => {
  const { readFileSync } = await import('node:fs');
  const source = (file: string) => readFileSync('src/' + file + '.tsx', 'utf8');
  assert.match(source('routes/__root'), /<body data-clarity-mask="true"/);
  assert.match(source('blocks/hero'), /data-clarity-unmask="true"/);
  assert.match(
    source('blocks/pricing'),
    /<div data-clarity-unmask="true"[^>]*>[\s\S]*<PricingTable[^>]*\/>\s*<\/div>\s*<PaymentProviderModal/
  );
});

test('Clarity cannot enable automatic consent prompts or treat hidden banners as consent', async () => {
  const { readFileSync } = await import('node:fs');
  const root = readFileSync('src/routes/__root.tsx', 'utf8');
  const banner = readFileSync('src/blocks/cookie-consent.tsx', 'utf8');
  assert.match(
    root,
    /const cookieConsentEnabled = configs\.cookie_consent_enabled === 'true';/
  );
  assert.match(root, /autoShow=\{consentEnabled\}/);
  assert.match(banner, /!reopened && \(!autoShow \|\| consent\)/);
  assert.equal(parseCookieConsent(undefined, true), null);
  assert.equal(parseCookieConsent('accepted', true), null);
  assert.equal(parseCookieConsent('rejected', true), 'rejected');
});
