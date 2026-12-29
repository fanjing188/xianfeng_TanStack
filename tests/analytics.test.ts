import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { SiteFooter } from '../src/components/site-footer';
import { clarityEvents, googleAnalyticsPage } from '../src/config/analytics';
import {
  clarityAllowed,
  startClarity,
  stopClarity,
  trackAnalyticsEvent,
} from '../src/lib/analytics';
import { parseCookieConsent } from '../src/lib/cookie-consent';
import { safeEmbedSetting } from '../src/lib/embed-ids';
import {
  pauseGoogleAnalytics,
  viewGoogleAnalyticsPage,
} from '../src/lib/google-analytics';

test('footer actions wait for hydration while ordinary links work in the initial HTML', () => {
  const html = renderToStaticMarkup(
    createElement(SiteFooter, {
      columns: [
        {
          title: 'Privacy',
          links: [
            { label: 'Cookie settings', onClick: () => {} },
            { label: 'Policy', href: 'https://example.test/privacy' },
          ],
        },
      ],
    })
  );
  assert.match(
    html,
    /<button\b[^>]*\bdisabled=""[^>]*>Cookie settings<\/button>/
  );
  assert.match(
    html,
    /<a\b[^>]*href="https:\/\/example\.test\/privacy"[^>]*>Policy<\/a>/
  );
});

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

test('Clarity loads once, strips event payloads, and works without GA', (t) => {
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
  assert.equal(trackAnalyticsEvent('purchase', params), false);
  assert.deepEqual(ga, []);
  stopClarity();
  trackAnalyticsEvent(event, params);
  assert.equal(reloads, 1);
  assert.deepEqual(browser.clarity?.q, [
    ['consentv2', { analytics_Storage: 'granted', ad_Storage: 'denied' }],
    ['event', event],
    ['consentv2', { analytics_Storage: 'denied', ad_Storage: 'denied' }],
  ]);
});

test('GA4 uses published page metadata and excludes private, preview and unknown URLs', () => {
  assert.equal(
    googleAnalyticsPage('/en/privacy-policy/', '?q=private')?.title,
    'Privacy policy'
  );
  for (const path of [
    '/admin',
    '/settings',
    '/sign-in',
    '/private',
    '/blog/preview',
  ])
    assert.equal(googleAnalyticsPage(path, ''), undefined);
  assert.equal(
    googleAnalyticsPage('/', '?adminReturn=0&adminReturn=1'),
    undefined
  );
  assert.equal(googleAnalyticsPage('/blog/post', '?preview'), undefined);
});

test('GA4 sends one consented view per public page and only sanitized event URLs', (t) => {
  const id = 'G-TEST1234';
  const site = 'https://example.test';
  const commands: unknown[][] = [];
  const scripts: { src: string; referrerPolicy: string }[] = [];
  const browser = {
    location: new URL(site + '/?example=private#local'),
    gtag: (...args: unknown[]) => commands.push(args),
  };
  let cookie = '';
  Object.assign(globalThis, {
    window: browser,
    document: {
      get cookie() {
        return cookie;
      },
      referrer: 'https://search.example/path?private=1',
      createElement: () => ({ addEventListener() {} }),
      head: {
        append: (script: (typeof scripts)[number]) => scripts.push(script),
      },
    },
  });
  t.after(() => {
    pauseGoogleAnalytics();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  });

  assert.equal(viewGoogleAnalyticsPage(id, site, '/', 'Home'), false);
  assert.equal(
    trackAnalyticsEvent('tool_open', () => ({})),
    false
  );
  assert.equal(scripts.length, 0);
  cookie = 'cookie_consent=accepted';
  assert.equal(
    viewGoogleAnalyticsPage(id, 'https://other.test', '/', 'Home'),
    false
  );
  assert.equal(viewGoogleAnalyticsPage(id, site, '/', 'Home', true), false);
  assert.equal(scripts.length, 0);
  cookie = 'cookie_consent=accepted-v2';
  assert.equal(viewGoogleAnalyticsPage(id, site, '/', 'Home', true), true);
  assert.equal(viewGoogleAnalyticsPage(id, site, '/', 'Home'), false);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0]?.referrerPolicy, 'no-referrer');
  assert.deepEqual(commands[0], [
    'consent',
    'default',
    {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    },
  ]);
  assert.deepEqual(commands[1], [
    'set',
    {
      page_location: site + '/',
      page_referrer: 'https://search.example',
      page_title: 'Home',
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    },
  ]);
  assert.deepEqual(commands[2], ['set', 'send_page_view', false]);
  assert.equal(commands[3]?.[0], 'js');
  assert.equal(
    trackAnalyticsEvent('download_image', () => ({ format: 'png' })),
    true
  );
  assert.deepEqual(commands.at(-1), [
    'event',
    'download_image',
    {
      format: 'png',
      page_location: site + '/',
      page_referrer: 'https://search.example',
      page_title: 'Home',
      send_to: id,
    },
  ]);

  browser.location = new URL(site + '/?adminReturn=1');
  assert.equal(
    trackAnalyticsEvent('download', () => ({})),
    false
  );
  browser.location = new URL(site + '/pricing?internal=1');
  assert.equal(
    trackAnalyticsEvent('plan_select', () => ({})),
    false
  );
  assert.equal(viewGoogleAnalyticsPage(id, site, '/pricing', 'Pricing'), true);
  assert.equal(
    commands.filter(([type, name]) => type === 'event' && name === 'page_view')
      .length,
    2
  );
  assert.equal(scripts.length, 1);
  cookie = 'cookie_consent=rejected';
  assert.equal(
    trackAnalyticsEvent('plan_select', () => ({})),
    false
  );
  pauseGoogleAnalytics();
  assert.equal(Reflect.get(browser, 'ga-disable-' + id), true);
});

test('a blocked GA loader disables dispatch until a new document is opened', (t) => {
  const id = 'G-BLOCKED123';
  const site = 'https://example.test';
  let onError: (() => void) | undefined;
  const browser = { location: new URL(site), dataLayer: [] as unknown[] };
  Object.assign(globalThis, {
    window: browser,
    document: {
      cookie: 'cookie_consent=accepted',
      referrer: '',
      createElement: () => ({
        addEventListener: (name: string, fn: () => void) => {
          assert.equal(name, 'error');
          onError = fn;
        },
      }),
      head: { append() {} },
    },
  });
  t.after(() => {
    pauseGoogleAnalytics();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  });
  assert.equal(viewGoogleAnalyticsPage(id, site, '/', 'Home'), true);
  assert(onError);
  onError();
  const count = browser.dataLayer.length;
  assert.equal(Reflect.get(browser, 'ga-disable-' + id), true);
  assert.equal(
    trackAnalyticsEvent('download', () => ({})),
    false
  );
  assert.equal(viewGoogleAnalyticsPage(id, site, '/', 'Home'), false);
  assert.equal(browser.dataLayer.length, count);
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

test('Cookie settings enable only while a banner listener can handle the first click', async () => {
  const {
    cookieSettingsReady,
    subscribeCookieSettingsReady,
    subscribeCookieSettingsOpen,
    openCookieSettings,
  } = await import('../src/lib/cookie-consent');
  const states: boolean[] = [];
  const unsubscribe = subscribeCookieSettingsReady(() =>
    states.push(cookieSettingsReady())
  );
  let opened = 0;
  assert.equal(cookieSettingsReady(), false);
  openCookieSettings();
  const remove = subscribeCookieSettingsOpen(() => opened++);
  assert.equal(opened, 0);
  openCookieSettings();
  assert.equal(opened, 1);
  remove();
  unsubscribe();
  assert.deepEqual(states, [true, false]);
  assert.equal(googleAnalyticsPage('/zh/pricing', '')?.path, '/pricing');
});
