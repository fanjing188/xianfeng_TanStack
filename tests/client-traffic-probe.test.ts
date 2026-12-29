import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import {
  getClientTrafficSnapshot,
  getClientTrafficTier,
  isLikelyAutomatedBrowser,
  markBusinessEngagement,
  startPageProbe,
  subscribeClientTrafficTier,
  type ClientTrafficTier,
  type TrafficBeaconPayload,
} from '../src/lib/client-traffic-probe';

function browser(t: TestContext) {
  const origin = 'https://site.example.test';
  const beacons: TrafficBeaconPayload[] = [];
  const ga: unknown[][] = [];
  const cleanups: (() => void)[] = [];
  const navigator = {
    webdriver: false,
    languages: ['en'],
    userAgent: 'Chrome',
  };
  const window = Object.assign(new EventTarget(), {
    navigator,
    location: new URL(origin + '/?email=private#private'),
    scrollY: 0,
    innerWidth: 1280,
    outerWidth: 1280,
    outerHeight: 900,
    gtag: (...args: unknown[]) => ga.push(args),
  });
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    referrer: 'https://www.google.com/search?q=private#private',
    createElement: () => ({ getContext: () => null }),
  });
  Object.assign(globalThis, { window, document });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => {
    for (const cleanup of cleanups) cleanup();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  });

  function advance(ms: number) {
    now += ms;
    t.mock.timers.tick(ms);
  }

  function send(
    target: EventTarget,
    type: string,
    values: Record<string, number | boolean> = {}
  ) {
    const { isTrusted = true, ...properties } = values;
    const event = Object.assign(new Event(type), properties);
    Object.defineProperty(event, 'isTrusted', { value: isTrusted });
    target.dispatchEvent(event);
  }

  function start(path = window.location.pathname) {
    const cleanup = startPageProbe(path, {
      sendBeacon: (payload) => beacons.push(payload),
    });
    cleanups.push(cleanup);
    return cleanup;
  }
  return {
    origin,
    window,
    document,
    navigator,
    beacons,
    ga,
    advance,
    send,
    start,
    cleanups,
  };
}

test('the probe is inert during SSR', () => {
  assert.equal(getClientTrafficTier(), 'suspected_bot');
  assert.equal(isLikelyAutomatedBrowser(), false);
  const cleanup = startPageProbe('/', {
    sendBeacon: () => assert.fail('SSR tried to send a beacon'),
  });
  markBusinessEngagement('generate_start');
  cleanup();
});

test('visible loading is passive and real movement upgrades the page once', (t) => {
  const { window, beacons, advance, send, start } = browser(t);
  const tiers: ClientTrafficTier[] = [];
  t.after(subscribeClientTrafficTier((tier) => tiers.push(tier)));
  const cleanup = start();

  assert.equal(getClientTrafficTier(), 'human_passive');
  advance(1500);
  assert.deepEqual(
    beacons.map((payload) => payload.stage),
    ['load']
  );
  assert.equal(beacons[0].path, '/');
  assert.equal(beacons[0].referrerHost, 'www.google.com');
  assert.doesNotMatch(JSON.stringify(beacons), /private|screen|Chrome/);

  send(window, 'pointermove', { clientX: 0, clientY: 0 });
  send(window, 'pointermove', { clientX: 14, clientY: 0 });
  send(window, 'pointermove', { clientX: 14, clientY: 9 });
  assert.equal(getClientTrafficTier(), 'human_passive');
  send(window, 'pointermove', { clientX: 14, clientY: 10 });
  assert.equal(getClientTrafficTier(), 'human_engaged');
  assert.equal(beacons.length, 1);
  advance(1499);
  assert.equal(beacons.length, 1);
  advance(1);
  assert.equal(beacons[1].pointerMoved, true);
  assert.equal(beacons[1].firstInteractionMs, 1500);
  assert.equal(beacons[1].stage, 'engage');
  send(window, 'pagehide');
  cleanup();
  cleanup();
  assert.equal(beacons.length, 2);
  assert.deepEqual(tiers, ['human_passive', 'human_engaged']);
});

test('early engagement replaces load and the next route starts fresh', (t) => {
  const { window, beacons, advance, send, start } = browser(t);
  const cleanup = start();
  send(window, 'touchstart');
  assert.equal(getClientTrafficTier(), 'human_passive');
  advance(100);
  window.scrollY = 150;
  send(window, 'scroll', { isTrusted: false });
  assert.equal(getClientTrafficTier(), 'human_passive');
  send(window, 'scroll');
  assert.equal(getClientTrafficTier(), 'human_engaged');
  advance(200);
  window.location.pathname = '/pricing';
  cleanup();
  assert.deepEqual(
    beacons.map((payload) => [payload.path, payload.stage]),
    [['/', 'engage']]
  );
  assert.equal(beacons[0].scrolled, true);
  assert.equal(beacons[0].dwellMs, 300);
  start();
  assert.equal(getClientTrafficTier(), 'human_passive');
  advance(1500);
  assert.equal(beacons[1].path, '/pricing');
  assert.equal(beacons[1].stage, 'load');
  assert.equal(beacons[1].scrolled, false);
});

test('hidden pages stay suspected until they become visible', (t) => {
  const { window, document, beacons, advance, send, start } = browser(t);
  document.visibilityState = 'hidden';
  start();
  advance(1500);
  send(window, 'keydown');
  assert.equal(getClientTrafficTier(), 'suspected_bot');
  assert.equal(beacons.length, 0);
  advance(1000);
  assert.equal(beacons[0].stage, 'load');
  assert.equal(beacons[0].visible, false);
  assert.equal(beacons[0].firstInteractionMs, null);
  document.visibilityState = 'visible';
  send(document, 'visibilitychange');
  assert.equal(getClientTrafficTier(), 'human_passive');
  send(window, 'touchstart');
  send(window, 'pagehide');
  assert.equal(beacons[1].touched, true);
  assert.equal(beacons[1].stage, 'engage');
});

test('strong automation signals keep their GA4 flag after allowlisted business engagement', (t) => {
  const { window, navigator, beacons, ga, advance, send, start } = browser(t);
  for (const signals of [
    { webdriver: true, userAgent: 'Chrome', languages: ['en'] },
    { webdriver: false, userAgent: 'HeadlessChrome', languages: ['en'] },
    { webdriver: false, userAgent: 'Chrome', languages: [] },
  ]) {
    Object.assign(navigator, signals);
    assert.equal(isLikelyAutomatedBrowser(), true);
    assert.equal(getClientTrafficTier(), 'bot_automated');
  }
  Object.assign(navigator, { webdriver: false, languages: ['en'] });
  window.outerWidth = 0;
  window.outerHeight = 0;
  assert.equal(getClientTrafficTier(), 'bot_automated');
  window.innerWidth = 0;
  assert.equal(getClientTrafficTier(), 'human_passive');
  navigator.webdriver = true;
  start();
  advance(100);
  send(window, 'keydown');
  assert.equal(getClientTrafficTier(), 'bot_automated');
  markBusinessEngagement('private body');
  assert.equal(getClientTrafficTier(), 'bot_automated');
  markBusinessEngagement('generate_start');
  assert.equal(getClientTrafficTier(), 'human_engaged');
  send(window, 'pagehide');
  assert.equal(beacons[0].businessAction, 'generate_start');
  assert.equal(beacons[0].webdriver, true);
});

test('software renderer is reduced to a cached boolean', async (t) => {
  const { document } = browser(t);
  let reads = 0;
  Object.assign(document, {
    createElement: () => ({
      getContext: () => ({
        getExtension: (name: string) =>
          name === 'WEBGL_debug_renderer_info'
            ? { UNMASKED_RENDERER_WEBGL: 1 }
            : null,
        getParameter: () => {
          reads++;
          return 'ANGLE (SwiftShader Device)';
        },
      }),
    }),
  });
  const probe = (await import(
    new URL(
      '../src/lib/client-traffic-probe.ts?software-renderer',
      import.meta.url
    ).href
  )) as typeof import('../src/lib/client-traffic-probe');
  assert.equal(probe.getClientTrafficTier(), 'bot_automated');
  assert.equal(probe.getClientTrafficSnapshot().softwareWebgl, true);
  assert.equal(reads, 1);
});

test('beacon queues JSON and falls back to keepalive when unavailable or refused', async (t) => {
  const { navigator, advance, send, window, cleanups } = browser(t);
  const queued: { endpoint: string; data: Blob }[] = [];
  const fallback: { endpoint: unknown; options: RequestInit | undefined }[] =
    [];
  t.mock.method(
    globalThis,
    'fetch',
    async (endpoint: RequestInfo | URL, options?: RequestInit) => {
      fallback.push({ endpoint, options });
      throw Error('network unavailable');
    }
  );
  Object.assign(navigator, {
    sendBeacon: (endpoint: string, data: Blob) => {
      queued.push({ endpoint, data });
      return queued.length === 1;
    },
  });
  cleanups.push(startPageProbe('/'));
  advance(1500);
  send(window, 'keydown');
  send(window, 'pagehide');
  assert.equal(queued.length, 2);
  assert.equal(queued[0].endpoint, '/api/analytics/collect');
  assert.equal(queued[0].data.type, 'application/json');
  assert.equal(JSON.parse(await queued[0].data.text()).stage, 'load');
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].endpoint, '/api/analytics/collect');
  assert.equal(fallback[0].options?.method, 'POST');
  assert.equal(fallback[0].options?.keepalive, true);
  assert.equal(fallback[0].options?.credentials, 'same-origin');
  assert.equal(JSON.parse(fallback[0].options?.body as string).stage, 'engage');
});

test('tool actions before the consent-gated probe mounts are never replayed', (t) => {
  const { start, advance, send, window, beacons } = browser(t);
  markBusinessEngagement('generate_start');
  assert.equal(getClientTrafficSnapshot().businessAction, undefined);
  start();
  advance(1500);
  send(window, 'pagehide');
  assert.equal(beacons.length, 1);
  assert.ok(beacons.every((b) => b.businessAction === undefined));
});

test('an action during a route transition belongs to neither page', (t) => {
  const { start, window, advance, beacons } = browser(t);
  const cleanup = start();
  advance(1500);
  window.location.pathname = '/pricing';
  markBusinessEngagement('generate_start');
  cleanup();
  start();
  advance(1500);
  assert.deepEqual(
    beacons.map(({ path, stage, businessAction }) => [
      path,
      stage,
      businessAction,
    ]),
    [
      ['/', 'load', undefined],
      ['/pricing', 'load', undefined],
    ]
  );
});
