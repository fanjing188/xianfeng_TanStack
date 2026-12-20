import { trafficBusinessEvents as businessActions } from '@/product/traffic';

import { aiCrawlerUa } from './traffic-classifier';

export type ClientTrafficTier =
  | 'human_engaged'
  | 'human_passive'
  | 'bot_automated'
  | 'suspected_bot';

export interface TrafficBeaconPayload {
  path: string;
  stage: 'load' | 'engage';
  visible: boolean;
  webdriver: boolean;
  outerZero: boolean;
  noLanguages: boolean;
  softwareWebgl: boolean;
  hasChromeRuntime?: boolean;
  pointerMoved: boolean;
  scrolled: boolean;
  keyPressed: boolean;
  touched: boolean;
  businessAction?: string;
  dwellMs: number;
  firstInteractionMs?: number | null;
  screenWidth?: number;
  screenHeight?: number;
  referrerHost?: string;
}

type BusinessAction = (typeof businessActions)[number];

export const knownCrawlerUa = new RegExp(
  `${aiCrawlerUa.source}|Googlebot|Bingbot|AhrefsBot|SemrushBot`,
  'i'
);
const headlessUa = /HeadlessChrome|PhantomJS|Playwright|Puppeteer/i;
const delayMs = 1500;
const hiddenDelayMs = 2500;
const maxDwellMs = 86_400_000;

type Snapshot = Omit<TrafficBeaconPayload, 'stage'> & {
  tier: ClientTrafficTier;
  isAutomated: boolean;
};

type Interaction = Pick<
  Snapshot,
  'pointerMoved' | 'scrolled' | 'keyPressed' | 'touched'
>;

type PageProbe = {
  path: string;
  startedAt: number;
  firstInteractionMs: number | null;
  businessAction?: BusinessAction;
  interaction: Interaction;
  engage: () => void;
  cleanup: () => void;
};

const noInteraction: Interaction = {
  pointerMoved: false,
  scrolled: false,
  keyPressed: false,
  touched: false,
};

let softwareWebgl: boolean | undefined;
let active: PageProbe | undefined;
let pendingBusiness: { path: string; action: BusinessAction } | undefined;
const listeners = new Set<(tier: ClientTrafficTier) => void>();
let lastTier: ClientTrafficTier | undefined;

export function isKnownCrawler(
  userAgent = browserNavigator()?.userAgent ?? ''
) {
  return knownCrawlerUa.test(userAgent);
}

function browserNavigator() {
  return typeof window === 'undefined' ? undefined : window.navigator;
}

function usesSoftwareWebgl() {
  if (softwareWebgl !== undefined) return softwareWebgl;
  softwareWebgl = false;
  let context: WebGLRenderingContext | null = null;
  try {
    context = document.createElement('canvas').getContext('webgl', {
      failIfMajorPerformanceCaveat: false,
    });
    const info = context?.getExtension('WEBGL_debug_renderer_info');
    if (info && context)
      softwareWebgl = /SwiftShader|llvmpipe|Mesa OffScreen/i.test(
        String(context.getParameter(info.UNMASKED_RENDERER_WEBGL))
      );
  } catch {
    // Renderer detection is optional. No pixels are drawn or read.
  } finally {
    try {
      context?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {}
  }
  return softwareWebgl;
}

function browserSignals() {
  const navigator = browserNavigator();
  const ua = navigator?.userAgent ?? '';
  const webdriver = navigator?.webdriver === true;
  const outerZero =
    !!navigator &&
    window.innerWidth > 0 &&
    window.outerWidth === 0 &&
    window.outerHeight === 0;
  const noLanguages = !!navigator && !navigator.languages?.length;
  const software = !!navigator && usesSoftwareWebgl();
  return {
    webdriver,
    outerZero,
    noLanguages,
    softwareWebgl: software,
    isAutomated:
      webdriver ||
      isKnownCrawler(ua) ||
      headlessUa.test(ua) ||
      outerZero ||
      noLanguages ||
      software,
  };
}

export function isLikelyAutomatedBrowser() {
  return browserSignals().isAutomated;
}

function isVisible() {
  return (
    typeof document !== 'undefined' && document.visibilityState === 'visible'
  );
}

function dwellTime(probe: PageProbe) {
  return Math.min(
    maxDwellMs,
    Math.max(0, Math.round(performance.now() - probe.startedAt))
  );
}

function referrerHost() {
  try {
    const referrer = new URL(document.referrer);
    if (referrer.protocol === 'https:' || referrer.protocol === 'http:')
      return referrer.hostname;
  } catch {}
}

export function getClientTrafficSnapshot(): Snapshot {
  const path = typeof window === 'undefined' ? '/' : window.location.pathname;
  return snapshot(active?.path === path ? active : undefined, path);
}

function snapshot(probe: PageProbe | undefined, path: string): Snapshot {
  const signals = browserSignals();
  const visible = isVisible();
  const businessAction =
    probe?.businessAction ??
    (pendingBusiness?.path === path ? pendingBusiness.action : undefined);
  const firstInteractionMs = probe?.firstInteractionMs ?? null;
  let tier: ClientTrafficTier = 'suspected_bot';
  if (businessAction) tier = 'human_engaged';
  else if (signals.isAutomated) tier = 'bot_automated';
  else if (firstInteractionMs !== null) tier = 'human_engaged';
  else if (visible) tier = 'human_passive';

  return {
    path: path.slice(0, 200),
    tier,
    visible,
    ...signals,
    ...(probe?.interaction ?? noInteraction),
    ...(businessAction ? { businessAction } : {}),
    dwellMs: probe ? dwellTime(probe) : 0,
    firstInteractionMs,
    referrerHost: referrerHost(),
  };
}

export function getClientTrafficTier() {
  return getClientTrafficSnapshot().tier;
}

export function clientTrafficAnalytics() {
  const { tier, isAutomated } = getClientTrafficSnapshot();
  return { traffic_tier: tier, is_automated: isAutomated };
}

export function subscribeClientTrafficTier(
  listener: (tier: ClientTrafficTier) => void
) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function reportTier(tier: ClientTrafficTier) {
  if (tier === lastTier) return;
  lastTier = tier;
  for (const listener of listeners) {
    try {
      listener(tier);
    } catch {}
  }
}

export function markBusinessEngagement(action: string) {
  const accepted = businessActions.find((candidate) => candidate === action);
  if (!accepted || typeof window === 'undefined') return;
  const path = window.location.pathname;
  if (active?.path === path) {
    active.businessAction ??= accepted;
    active.engage();
  } else {
    pendingBusiness = { path, action: accepted };
    reportTier('human_engaged');
  }
}

function sendTrafficBeacon(payload: TrafficBeaconPayload) {
  const endpoint = '/api/analytics/collect';
  try {
    const json = JSON.stringify(payload);
    try {
      if (
        window.navigator.sendBeacon?.(
          endpoint,
          new Blob([json], { type: 'application/json' })
        )
      )
        return;
    } catch {}
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json,
      keepalive: true,
      credentials: 'same-origin',
    }).catch(() => {});
  } catch {
    // Collection is best effort, including during navigation.
  }
}

export function startPageProbe(
  pathname: string,
  {
    sendBeacon = sendTrafficBeacon,
    onEngaged,
  }: {
    sendBeacon?: (payload: TrafficBeaconPayload) => void;
    onEngaged?: (snapshot: Snapshot) => void;
  } = {}
) {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !pathname.startsWith('/') ||
    /[?#]/.test(pathname)
  )
    return () => {};

  active?.cleanup();
  const probe: PageProbe = {
    path: pathname,
    startedAt: performance.now(),
    firstInteractionMs: null,
    businessAction:
      pendingBusiness?.path === pathname ? pendingBusiness.action : undefined,
    interaction: { ...noInteraction },
    engage,
    cleanup,
  };
  active = probe;
  pendingBusiness = undefined;
  let closed = false;
  let loadSent = false;
  let engageSent = false;
  let loadTimer: ReturnType<typeof setTimeout>;
  let engageTimer: ReturnType<typeof setTimeout> | undefined;
  let pointerPosition: { x: number; y: number } | undefined;
  let pointerDistance = 0;
  const initialScroll = window.scrollY;

  function emit(stage: TrafficBeaconPayload['stage']) {
    try {
      const { tier, isAutomated, ...payload } = snapshot(probe, pathname);
      sendBeacon({ ...payload, stage });
    } catch {}
  }

  function load() {
    if (loadSent || engageSent || probe.firstInteractionMs !== null) return;
    const dwellMs = dwellTime(probe);
    if (!isVisible() && dwellMs < hiddenDelayMs) {
      loadTimer = setTimeout(load, hiddenDelayMs - dwellMs);
      return;
    }
    loadSent = true;
    emit('load');
  }

  function flushEngagement() {
    if (engageSent || probe.firstInteractionMs === null) return;
    engageSent = true;
    emit('engage');
  }

  function engage() {
    const dwellMs = dwellTime(probe);
    if (!probe.businessAction && (dwellMs < 80 || isLikelyAutomatedBrowser()))
      return;
    if (probe.firstInteractionMs !== null) return;
    probe.firstInteractionMs = dwellMs;
    clearTimeout(loadTimer);
    engageTimer = setTimeout(flushEngagement, delayMs);
    const current = snapshot(probe, pathname);
    reportTier(current.tier);
    try {
      onEngaged?.(current);
    } catch {}
  }

  function interact(event: Event, key: keyof Interaction) {
    if (!event.isTrusted || !isVisible() || probe.interaction[key]) return;
    if (dwellTime(probe) < 80) return;
    probe.interaction[key] = true;
    engage();
  }

  function onPointer(event: PointerEvent) {
    if (!event.isTrusted || !isVisible() || probe.interaction.pointerMoved)
      return;
    if (pointerPosition)
      pointerDistance += Math.hypot(
        event.clientX - pointerPosition.x,
        event.clientY - pointerPosition.y
      );
    pointerPosition = { x: event.clientX, y: event.clientY };
    if (pointerDistance >= 24) interact(event, 'pointerMoved');
  }

  function onScroll(event: Event) {
    if (Math.abs(window.scrollY - initialScroll) >= 150)
      interact(event, 'scrolled');
  }

  const onKey = (event: KeyboardEvent) => interact(event, 'keyPressed');
  const onTouch = (event: TouchEvent) => interact(event, 'touched');
  const onVisibility = () => {
    reportTier(snapshot(probe, pathname).tier);
    if (isVisible() && dwellTime(probe) >= delayMs) load();
  };
  const passive = { passive: true };
  window.addEventListener('pointermove', onPointer, passive);
  window.addEventListener('scroll', onScroll, passive);
  window.addEventListener('keydown', onKey, passive);
  window.addEventListener('touchstart', onTouch, passive);
  window.addEventListener('pagehide', flushEngagement);
  document.addEventListener('visibilitychange', onVisibility);
  loadTimer = setTimeout(load, delayMs);

  function cleanup() {
    if (closed) return;
    closed = true;
    clearTimeout(loadTimer);
    clearTimeout(engageTimer);
    window.removeEventListener('pointermove', onPointer);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('touchstart', onTouch);
    window.removeEventListener('pagehide', flushEngagement);
    document.removeEventListener('visibilitychange', onVisibility);
    flushEngagement();
    if (active === probe) active = undefined;
  }

  if (probe.businessAction) engage();
  else reportTier(snapshot(probe, pathname).tier);
  return cleanup;
}
