import { googleAnalyticsPage } from '@/config/analytics';

import { readCookieConsent } from './cookie-consent';
import { safeEmbedSetting } from './embed-ids';

type GoogleTag = (...args: unknown[]) => void;
type GoogleAnalyticsWindow = Window & {
  gtag?: GoogleTag;
  dataLayer?: unknown[];
};

interface PageContext {
  id: string;
  path: string;
  location: string;
  title: string;
  referrer: string;
  clarity: boolean;
}

let active: PageContext | undefined;
let loadedId = '';
let failedId = '';

function referrerOrigin(referrer: string) {
  try {
    const url = new URL(referrer);
    if (['http:', 'https:'].includes(url.protocol)) return url.origin;
  } catch {}
  return '';
}

function pageParameters(page: PageContext) {
  return {
    page_location: page.location,
    page_referrer: page.referrer,
    page_title: page.title,
  };
}

export function pauseGoogleAnalytics() {
  if (!active) return;
  Reflect.set(window, `ga-disable-${active.id}`, true);
  active = undefined;
}

export function viewGoogleAnalyticsPage(
  rawId: string,
  site: string,
  path: string,
  title: string,
  clarity = false
) {
  const id = safeEmbedSetting('google_analytics_id', rawId);
  const w = window as GoogleAnalyticsWindow;
  const origin = w.location.origin;
  if (
    !id ||
    id === failedId ||
    origin !== referrerOrigin(site) ||
    path !== w.location.pathname ||
    !googleAnalyticsPage(path, w.location.search) ||
    readCookieConsent(clarity) !== 'accepted'
  ) {
    pauseGoogleAnalytics();
    return false;
  }
  if (active?.id === id && active.path === path) {
    active.clarity = clarity;
    return false;
  }

  const page: PageContext = {
    id,
    path,
    clarity,
    location: origin + path,
    title,
    referrer: active?.location ?? referrerOrigin(document.referrer),
  };
  pauseGoogleAnalytics();
  active = page;
  Reflect.set(w, `ga-disable-${id}`, false);

  try {
    if (loadedId !== id) {
      w.dataLayer ??= [];
      w.gtag ??= function () {
        w.dataLayer?.push(arguments);
      };
      w.gtag('consent', 'default', {
        analytics_storage: 'granted',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
      });
      const initialSettings = {
        ...pageParameters(page),
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
      };
      w.gtag('set', initialSettings);
      w.gtag('set', 'send_page_view', false);
      w.gtag('js', new Date());
      w.gtag('config', id, {
        ...initialSettings,
        send_page_view: false,
      });
      const script = document.createElement('script');
      script.async = true;
      script.referrerPolicy = 'no-referrer';
      script.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
      script.addEventListener('error', () => {
        failedId = id;
        if (active?.id === id) pauseGoogleAnalytics();
      });
      loadedId = id;
      document.head.append(script);
    }

    w.gtag?.('set', pageParameters(page));
    return sendGoogleAnalyticsEvent('page_view', () => ({}));
  } catch {
    // An unavailable third-party tag must never break navigation.
    failedId = id;
    pauseGoogleAnalytics();
    return false;
  }
}

export function sendGoogleAnalyticsEvent(
  name: string,
  params: () => Record<string, unknown>
) {
  if (!active || typeof window === 'undefined') return false;
  const w = window as GoogleAnalyticsWindow;
  if (
    Reflect.get(w, `ga-disable-${active.id}`) ||
    active.path !== w.location.pathname ||
    !googleAnalyticsPage(active.path, w.location.search) ||
    readCookieConsent(active.clarity) !== 'accepted' ||
    typeof w.gtag !== 'function'
  ) {
    return false;
  }
  try {
    w.gtag('event', name, {
      ...params(),
      ...pageParameters(active),
      send_to: active.id,
    });
    return true;
  } catch {
    return false;
  }
}
