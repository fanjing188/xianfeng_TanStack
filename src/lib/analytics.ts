import { capabilities } from '@/product/capabilities';

import { markBusinessEngagement } from '@/lib/client-traffic-probe';

import { clarityEvents } from '../config/analytics';
import { safeEmbedSetting } from './embed-ids';

type Command = (...args: unknown[]) => void;
type ClarityWindow = Window & { clarity?: Command & { q?: unknown[][] } };
let activeId = '';

export function clarityAllowed(url: URL, site: string, referrer: string) {
  try {
    if (
      url.protocol !== 'https:' ||
      url.origin !== new URL(site).origin ||
      url.search ||
      url.hash ||
      url.username ||
      url.password ||
      /^(localhost|127\.|\[::1\])/.test(url.hostname)
    )
      return false;
    if (!referrer) return true;
    const from = new URL(referrer);
    return !from.search && !from.hash && from.pathname === '/';
  } catch {
    return false;
  }
}

export function clarityCommand(...args: unknown[]) {
  try {
    if (activeId) (window as ClarityWindow).clarity?.(...args);
  } catch {
    // Optional analytics must not interrupt the product.
  }
}

// Product code calls its existing analytics handler once. Never forward GA payloads.
export function trackAnalyticsEvent(
  name: string,
  googleParams: () => Record<string, unknown>
) {
  if (typeof window === 'undefined') return false;
  if (capabilities.trafficAnalytics) markBusinessEngagement(name);
  if (activeId && clarityEvents.has(name)) clarityCommand('event', name);
  const gtag = (window as Window & { gtag?: Command }).gtag;
  if (typeof gtag !== 'function') return false;
  try {
    gtag('event', name, googleParams());
    return true;
  } catch {
    return false;
  }
}

export function startClarity(id: string) {
  id = safeEmbedSetting('clarity_project_id', id);
  const w = window as ClarityWindow;
  if (activeId) return activeId === id;
  if (w.clarity || !id) return false;
  const queue: unknown[][] = [];
  w.clarity = Object.assign(
    (...args: unknown[]) => {
      queue.push(args);
    },
    { q: queue }
  );
  activeId = id;
  clarityCommand('consentv2', {
    analytics_Storage: 'granted',
    ad_Storage: 'denied',
  });
  const script = document.createElement('script');
  script.async = true;
  script.referrerPolicy = 'no-referrer';
  script.src = 'https://www.clarity.ms/tag/' + id;
  script.onerror = () => {
    activeId = '';
    queue.length = 0;
  };
  document.head.append(script);
  return true;
}

export function stopClarity() {
  if (!activeId) return;
  clarityCommand('consentv2', {
    analytics_Storage: 'denied',
    ad_Storage: 'denied',
  });
  activeId = '';
  // Denial alone still permits cookieless recording. Discard the JS realm.
  window.location.reload();
}
