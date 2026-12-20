import { createHmac, timingSafeEqual } from 'node:crypto';
import { capabilities } from '@/product/capabilities';

import { AUTH_SECRET_PLACEHOLDER, envConfigs } from '@/config';
import { getCookieFromHeader } from '@/lib/cookie';
import { COOKIE_CONSENT_NAME, parseCookieConsent } from '@/lib/cookie-consent';
import { getPaymentLanding, validatedLanding } from '@/lib/payment-attribution';

const LANDING_COOKIE = 'payment_landing_v2';
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const MAX_AGE_MS = MAX_AGE_SECONDS * 1000;

interface CookieOptions {
  secret?: string;
  now?: number;
  secureSite?: boolean;
}

function signingKey(secret = envConfigs.auth_secret) {
  const normalized = secret?.trim();
  if (
    !normalized ||
    normalized === AUTH_SECRET_PLACEHOLDER ||
    normalized.endsWith('-dev-secret-change-in-production')
  )
    return;
  return secret;
}

function signature(payload: string, secret: string) {
  return createHmac('sha256', secret)
    .update(`${LANDING_COOKIE}:${payload}`)
    .digest();
}

export function capturePaymentLandingCookie(
  request: Request,
  response: Response,
  ownHost: string,
  { secret, now = Date.now(), secureSite = false }: CookieOptions = {}
) {
  const key = signingKey(secret);
  const cookies = request.headers.get('cookie');
  if (
    !key ||
    cookiesDeclined(cookies) ||
    !Number.isSafeInteger(now) ||
    now <= 0
  )
    return;
  const landing = getPaymentLanding(request, response, ownHost);
  if (!landing) return;
  if (
    paymentLandingFromCookie(cookies, {
      secret: key,
      now,
    })
  )
    return;

  const payload = Buffer.from(
    JSON.stringify({ issuedAt: now, landing })
  ).toString('base64url');
  const mac = signature(payload, key).toString('hex');
  return `${LANDING_COOKIE}=${payload}.${mac}; Max-Age=${MAX_AGE_SECONDS}; Path=/; SameSite=Lax; HttpOnly${secureSite || new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}

export function paymentLandingFromCookie(
  cookieHeader: string | null,
  { secret, now = Date.now() }: CookieOptions = {}
) {
  const key = signingKey(secret);
  const value = getCookieFromHeader(cookieHeader, LANDING_COOKIE);
  if (
    !key ||
    !value ||
    value.length > 600 ||
    cookiesDeclined(cookieHeader) ||
    !Number.isSafeInteger(now)
  )
    return;
  const match = /^([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(value);
  if (!match?.[1] || !match[2]) return;
  const [, payload, mac] = match;
  try {
    if (!timingSafeEqual(signature(payload, key), Buffer.from(mac, 'hex')))
      return;
    const { issuedAt, landing } = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    );
    if (
      !Number.isSafeInteger(issuedAt) ||
      issuedAt <= 0 ||
      issuedAt > now ||
      now - issuedAt >= MAX_AGE_MS
    )
      return;
    return validatedLanding(landing);
  } catch {
    // No attribution evidence is needed to complete checkout.
    return undefined;
  }
}

function cookiesDeclined(cookieHeader: string | null) {
  return (
    parseCookieConsent(
      getCookieFromHeader(cookieHeader, COOKIE_CONSENT_NAME)
    ) === 'rejected'
  );
}

/** The cookie is optional evidence, independent of payment authorization. */
export function paymentLandingForCheckout(request: Request) {
  if (!capabilities.trafficAnalytics || !capabilities.billing) return;
  return paymentLandingFromCookie(request.headers.get('cookie'));
}
