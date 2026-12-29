import { getCookie, setCookie } from '@/lib/cookie';

export const COOKIE_CONSENT_NAME = 'cookie_consent';
export const COOKIE_CONSENT_DAYS = 365;

export type CookieConsent = 'accepted' | 'rejected' | null;

const CHANGE_EVENT = 'cookie-consent-change';

export function parseCookieConsent(
  value: string | undefined,
  clarity = false
): CookieConsent {
  if (value === 'accepted-v2') return 'accepted';
  if (clarity && value === 'accepted') return null;
  return value === 'accepted' || value === 'rejected' ? value : null;
}

export function readCookieConsent(clarity = false): CookieConsent {
  if (typeof document === 'undefined') return null;
  return parseCookieConsent(getCookie(COOKIE_CONSENT_NAME), clarity);
}

export function saveCookieConsent(
  value: 'accepted' | 'rejected',
  clarity = false
) {
  setCookie(
    COOKIE_CONSENT_NAME,
    clarity && value === 'accepted' ? 'accepted-v2' : value,
    COOKIE_CONSENT_DAYS
  );

  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

export function subscribeCookieConsent(callback: () => void) {
  // A choice may have changed in another tab or during a back/forward restore.
  const events = [CHANGE_EVENT, 'focus', 'pageshow'];
  for (const event of events) window.addEventListener(event, callback);
  return () => {
    for (const event of events) window.removeEventListener(event, callback);
  };
}

/** Re-open the banner so visitors can change (or withdraw) their choice. */
export function openCookieSettings() {
  openHandlers.forEach((handler) => handler());
}

const openHandlers = new Set<() => void>();
const readyListeners = new Set<() => void>();

export function cookieSettingsReady() {
  return openHandlers.size > 0;
}

export function subscribeCookieSettingsReady(listener: () => void) {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

export function subscribeCookieSettingsOpen(callback: () => void) {
  openHandlers.add(callback);
  readyListeners.forEach((listener) => listener());
  return () => {
    openHandlers.delete(callback);
    readyListeners.forEach((listener) => listener());
  };
}
