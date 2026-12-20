import handler from '@tanstack/react-start/server-entry';

import { envConfigs } from './config';
import { getAdminPanelPath } from './config/admin-panel';
import { runWithDbScope } from './core/db/request-scope';
import { isCloudflareWorker } from './core/db/runtime';
import {
  hasPathPrefix,
  INTERNAL_ADMIN_PATH,
  isRetiredAdminPath,
  replacePathPrefix,
} from './lib/admin-panel-path';
import { setAuthPageRobotsHeader } from './lib/auth-page-indexing';
import {
  getCookieFromHeader,
  REFERRER_COOKIE,
  sanitizeReferrer,
  sanitizeUtm,
} from './lib/cookie';
import { ADMIN_RETURN_PARAM } from './lib/redirect';
import { respErr } from './lib/resp';
import { locales } from './paraglide/runtime.js';
import { paraglideMiddleware } from './paraglide/server.js';
import { sitePathAccess } from './product/access';
import { capabilities } from './product/capabilities';
import { publicTools } from './product/tools';
import {
  adminPageHeaders,
  getAdminPageAccess,
  getAdminSignInHref,
} from './server/admin/page-access';
import { observeRequestErrors } from './server/request-errors';

// The recurring timer belongs to the long-lived Node server.
if (
  import.meta.env.PROD &&
  capabilities.googleTrafficSync &&
  !isCloudflareWorker &&
  typeof process !== 'undefined' &&
  process.release?.name === 'node' &&
  envConfigs.database_url
) {
  void import('./server/traffic/google-sync')
    .then(({ startGoogleSyncScheduler }) => startGoogleSyncScheduler())
    .catch(() =>
      console.error('Google traffic sync scheduler failed to start')
    );
}

const adminReturnPath = /^\/(?:zh\/)?(?:sign-in|sign-up|verify-email)\/?$/;

// On Cloudflare Workers, stash the binding env (D1, ASSETS, …) on globalThis
// so synchronous code paths (e.g. the db() singleton with DATABASE_PROVIDER=d1)
// can reach bindings without threading the request context through every call.
// The specifier is kept non-literal so bundlers leave the import to runtime;
// outside workerd the import rejects and we just move on.
const CF_WORKERS_MODULE = 'cloudflare:workers';
let cfEnvPromise: Promise<void> | null = null;

function ensureCloudflareEnv(): Promise<void> {
  if (!cfEnvPromise) {
    cfEnvPromise = import(/* @vite-ignore */ CF_WORKERS_MODULE)
      .then((mod) => {
        (globalThis as any).__CF_ENV__ = mod.env;
        ensureDefaultUserAgent();
      })
      .catch(() => {
        // Not running on Cloudflare Workers — nothing to stash.
      });
  }
  return cfEnvPromise;
}

// Cloudflare Workers' fetch sends no User-Agent, while Node's adds one. Some
// APIs reject UA-less requests (GitHub → 403, WeChat Pay v3 → 400), so on
// Workers give every outbound request a default UA unless it sets its own.
let fetchPatched = false;

function ensureDefaultUserAgent() {
  if (fetchPatched) return;
  fetchPatched = true;
  const nativeFetch = globalThis.fetch;
  const userAgent = `${envConfigs.app_name || 'xianfeng_Tanstack'} (+${envConfigs.app_url})`;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    if (headers.has('user-agent')) return nativeFetch(input, init);
    headers.set('user-agent', userAgent);
    return nativeFetch(input, { ...init, headers });
  }) as typeof fetch;
}

const UTM_COOKIE_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
];
const ATTRIBUTION_COOKIE_ATTRS = 'Max-Age=2592000; Path=/; SameSite=Lax';

// Behind a proxy req.url can carry an internal host, so also treat the public
// app URL as "self" when filtering referrers.
function appHost(part: 'host' | 'hostname' = 'host'): string {
  try {
    return new URL(envConfigs.app_url)[part];
  } catch {
    return '';
  }
}

// Custom server entry — wraps every request in a db scope (one db client per
// request on Workers, see core/db/request-scope.ts) and Paraglide's middleware
// so getLocale() resolves per-request (AsyncLocalStorage) during SSR.
export default {
  async fetch(req: Request): Promise<Response> {
    await ensureCloudflareEnv();
    // Wrap the whole request so anything before/after the handler shares
    // the same db client too.
    return capabilities.database
      ? runWithDbScope(async () => {
          const serve = async () => {
            const observedAtMs = Date.now();
            const started = performance.now();
            const response = await handleRequest(req);
            if (capabilities.trafficAnalytics) {
              const { observeServerRequest } =
                await import('@/server/traffic/collector');
              await observeServerRequest(req, response, {
                observedAtMs,
                durationMs: performance.now() - started,
              });
            }
            return response;
          };
          if (!capabilities.admin) return serve();
          return observeRequestErrors(
            serve,
            async (entry) => {
              const { recordSystemLog } = await import('./server/system-log');
              await recordSystemLog(entry);
            },
            performance.now()
          );
        })
      : handleRequest(req);
  },
};

// The homepage only serves HTML. Prefer the most specific media range,
// including an explicit q=0 exclusion, before falling back to wildcards.
function acceptsHomepage(accept: string) {
  const ranges = accept
    .toLowerCase()
    .split(',')
    .map((part) => part.split(';').map((v) => v.trim()));
  for (const type of ['text/html', 'text/*', '*/*']) {
    const match = ranges.find(([name]) => name === type);
    if (match) {
      const weight = match.slice(1).find((p) => /^q\s*=/.test(p));
      return !weight || Number(weight.split('=')[1]) > 0;
    }
  }
  return false;
}
// The index loader redirects a single-tool site's home to its only tool.
// The browser sends its original Accept header again after that redirect.
const homePaths = new Set<string>();
for (const prefix of ['', ...locales.map((locale) => '/' + locale)]) {
  homePaths.add(prefix || '/');
  homePaths.add(prefix + '/');
  if (!capabilities.legacy && publicTools.length === 1) {
    const landing = prefix + publicTools[0].path;
    homePaths.add(landing);
    homePaths.add(landing + '/');
  }
}

async function handleRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const panelPath = getAdminPanelPath();
  const access = sitePathAccess(url.pathname, capabilities, panelPath);
  if (access === 'api') {
    return respErr('Not Found', { status: 404 });
  }
  if (access === 'page' || isRetiredAdminPath(url.pathname, panelPath)) {
    return new Response('Not Found', {
      status: 404,
      headers: adminPageHeaders,
    });
  }

  const isPanel = hasPathPrefix(url.pathname, panelPath);
  if (isPanel) {
    const access = await getAdminPageAccess(req, url.pathname);
    if (access === 'denied') {
      return new Response('Not Found', {
        status: 404,
        headers: adminPageHeaders,
      });
    }
    if (access === 'sign-in') {
      return new Response(null, {
        status: 302,
        headers: {
          ...adminPageHeaders,
          Location: getAdminSignInHref(req, url),
        },
      });
    }
  }

  const homepage =
    homePaths.has(url.pathname) &&
    (req.method === 'GET' || req.method === 'HEAD');
  const accept = req.headers.get('accept');
  if (homepage && accept) {
    if (!acceptsHomepage(accept)) {
      return new Response(null, {
        status: 406,
        headers: { Vary: 'Accept', 'Cache-Control': 'no-store' },
      });
    }
    // Start only recognizes literal text/html and */* in its router.
    if (
      !accept
        .split(',')
        .some((part) =>
          ['text/html', '*/*'].includes(part.split(';')[0].trim())
        )
    ) {
      const headers = new Headers(req.headers);
      headers.set('accept', 'text/html');
      req = new Request(req.url, {
        method: req.method,
        headers,
        signal: req.signal,
      });
    }
  }
  const result = await paraglideMiddleware(req, () => handler.fetch(req), {
    effectiveRequestUrl: isPanel
      ? replacePathPrefix(url, panelPath, INTERNAL_ADMIN_PATH)
      : undefined,
  });
  // Redirects can have immutable headers. Attribution may need to append cookies.
  let response = capabilities.auth ? new Response(result.body, result) : result;
  if (
    isPanel ||
    (adminReturnPath.test(url.pathname) &&
      url.searchParams.get(ADMIN_RETURN_PARAM) === '1')
  ) {
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(adminPageHeaders)) {
      headers.set(key, value);
    }
    response = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  if (homepage) {
    const headers = new Headers(response.headers);
    headers.append('Vary', 'Accept');
    response = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  if (capabilities.auth) setAuthPageRobotsHeader(url, response.headers);
  if (!capabilities.database || !capabilities.auth) return response;

  // Filters in the panel and admin API can contain real UTM field names.
  if (
    isPanel ||
    hasPathPrefix(url.pathname, '/api') ||
    req.method !== 'GET' ||
    !accept?.toLowerCase().includes('text/html')
  )
    return response;

  // First-touch attribution: remember UTM params for 30 days so sign-up can
  // stamp them onto the user row. Never overwrite an existing cookie.
  const params = url.searchParams;
  const cookieHeader = req.headers.get('cookie');
  if (capabilities.trafficAnalytics && capabilities.billing) {
    const { capturePaymentLandingCookie } =
      await import('./server/payment-landing-cookie');
    const landingCookie = capturePaymentLandingCookie(
      req,
      response,
      appHost('hostname'),
      { secureSite: envConfigs.app_url.startsWith('https:') }
    );
    if (landingCookie) {
      response.headers.append('Set-Cookie', landingCookie);
      response.headers.set('Cache-Control', 'private, no-store');
    }
  }
  for (const key of UTM_COOKIE_KEYS) {
    const value = params.get(key);
    if (!value || getCookieFromHeader(cookieHeader, key)) continue;
    const sanitized = sanitizeUtm(value);
    if (sanitized) {
      response.headers.append(
        'Set-Cookie',
        `${key}=${encodeURIComponent(sanitized)}; ${ATTRIBUTION_COOKIE_ATTRS}`
      );
    }
  }
  // First-touch referrer: only page navigations arriving from another site.
  // Browsers usually trim cross-site referrers to the origin, which is fine.
  const referer = req.headers.get('referer');
  if (referer && !getCookieFromHeader(cookieHeader, REFERRER_COOKIE)) {
    const sanitized = sanitizeReferrer(referer, [
      new URL(req.url).host,
      appHost(),
    ]);
    if (sanitized) {
      response.headers.append(
        'Set-Cookie',
        `${REFERRER_COOKIE}=${encodeURIComponent(sanitized)}; ${ATTRIBUTION_COOKIE_ATTRS}`
      );
    }
  }
  return response;
}
