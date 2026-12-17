import assert from 'node:assert/strict';
import { test as nodeTest } from 'node:test';

import {
  bucketDwellMs,
  classifyBeaconUpgrade,
  classifyServerTraffic,
  detectDeviceType,
  normalizeTrafficPathGroup,
  type ServerTrafficInput,
} from '../src/lib/traffic-classifier';
import type { TrafficBeaconPayload } from '../src/lib/traffic-types';

const test = (globalThis as { test?: typeof nodeTest }).test ?? nodeTest;

const base: ServerTrafficInput = {
  pathname: '/',
  userAgent:
    'Mozilla/5.0 (X11; Linux) AppleWebKit/537.36 Chrome/132.0.0.0 Safari/537.36',
  headers: new Headers({
    'accept-language': 'en-US',
    'sec-ch-ua': '"Chromium";v="132"',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  }),
};
const beacon: TrafficBeaconPayload = {
  path: '/',
  stage: 'load',
  dwellMs: 500,
  visible: true,
  webdriver: false,
  outerZero: false,
  softwareWebgl: false,
  pointerMoved: false,
  scrolled: false,
  keyPressed: false,
  touched: false,
  noLanguages: false,
};

test('classifies known crawler families, scanners, and unclassified browsers', () => {
  for (const [userAgent, expected] of [
    ['Googlebot/2.1', 'bot_search'],
    ['bingbot/2.0', 'bot_search'],
    ['Mozilla/5.0 (compatible; OAI-SearchBot/1.0)', 'bot_ai'],
    ['Google-Extended', 'bot_ai'],
    ['ClaudeBot/1.0', 'bot_ai'],
    ['Twitterbot/1.0', 'bot_preview'],
    ['Pingdom.com_bot_version_1.4', 'bot_preview'],
    ['Mozilla/5.0 HeadlessChrome/132.0', 'bot_automated'],
    ['python-requests/2.31.0', 'bot_automated'],
  ])
    assert.equal(
      classifyServerTraffic({ ...base, userAgent }).trafficClass,
      expected
    );
  for (const pathname of [
    '/wordpress/wp-login.php',
    '/%252eenv.local',
    '/.git/config',
    '/actuator/health',
  ]) {
    const result = classifyServerTraffic({ ...base, pathname });
    assert.equal(result.botFamily, 'scanner');
    assert.equal(result.trafficClass, 'bot_automated');
  }
  assert.deepEqual(classifyServerTraffic(base).reasons, ['awaiting_js_beacon']);
});

test('trusted negative bot claim detects spoofing while ASN only contributes a score', () => {
  const spoof = { ...base, userAgent: 'Googlebot/2.1', cfVerifiedBot: false };
  assert.equal(classifyServerTraffic(spoof).trafficClass, 'bot_search');
  const matched = classifyServerTraffic({ ...spoof, edgeTrusted: true });
  assert.equal(matched.botFamily, 'spoofed');
  assert.equal(matched.trafficClass, 'bot_automated');
  assert.ok(matched.reasons.includes('spoofed_search_bot'));
  const datacenter = classifyServerTraffic({
    ...base,
    edgeTrusted: true,
    asn: 16509,
  });
  assert.equal(datacenter.trafficClass, 'suspected_bot');
  assert.ok(datacenter.reasons.includes('dc_asn'));
  assert.equal(classifyServerTraffic({ ...base, asn: 16509 }).score, 0);
  const mismatched = classifyServerTraffic({ ...base, headers: new Headers() });
  for (const reason of [
    'missing_accept_language',
    'missing_sec_ch_ua',
    'missing_sec_fetch',
  ])
    assert.ok(mismatched.reasons.some((item) => item === reason));
});

test('visible load is passive, real interaction is engaged, and automation is preserved', () => {
  assert.equal(
    classifyBeaconUpgrade(base, beacon).trafficClass,
    'human_passive'
  );
  assert.equal(
    classifyBeaconUpgrade(base, { ...beacon, visible: false }).trafficClass,
    'suspected_bot'
  );
  assert.equal(
    classifyBeaconUpgrade(base, {
      ...beacon,
      stage: 'engage',
      scrolled: true,
    }).trafficClass,
    'human_engaged'
  );
  for (const field of ['webdriver', 'outerZero', 'softwareWebgl'] as const) {
    const result = classifyBeaconUpgrade(base, {
      ...beacon,
      [field]: true,
      pointerMoved: true,
    });
    assert.equal(result.trafficClass, 'bot_automated');
    assert.equal(result.botFamily, 'headless');
  }
  assert.equal(
    classifyBeaconUpgrade(base, {
      ...beacon,
      stage: 'engage',
      pointerMoved: true,
      dwellMs: 15,
    }).trafficClass,
    'suspected_bot'
  );
  assert.equal(
    classifyBeaconUpgrade({ ...base, userAgent: 'GPTBot' }, beacon)
      .trafficClass,
    'bot_ai'
  );
});

test('normalizes public, private and unknown groups and keeps dwell boundaries', () => {
  for (const [path, group] of [
    ['/zh/', '/'],
    ['/pricing/', '/pricing'],
    ['/en/pricing/', '/pricing'],
    ['/blog/example', '/blog'],
    ['/sign-in?return=/foo', '/auth'],
    ['/settings/tasks/id', '/account'],
    ['/llms-full.txt', '/llms-full.txt'],
    ['/unknown/anything', '/other'],
    ['/404', '/not-found'],
  ])
    assert.equal(normalizeTrafficPathGroup(path), group);
  assert.deepEqual([0, 1, 2999, 3000, 15000, 59999, 60000].map(bucketDwellMs), [
    'none',
    'under_3s',
    'under_3s',
    '3_15s',
    '15_60s',
    '15_60s',
    'over_60s',
  ]);
  assert.equal(detectDeviceType(base.userAgent), 'desktop');
  assert.equal(
    detectDeviceType('Mozilla/5.0 (Android 15; Mobile) Chrome/130'),
    'mobile'
  );
  assert.equal(
    detectDeviceType('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)'),
    'tablet'
  );
  assert.equal(detectDeviceType('GPTBot'), 'bot');
  assert.equal(detectDeviceType(''), 'unknown');
});
