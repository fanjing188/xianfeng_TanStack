import { createHash, timingSafeEqual } from 'node:crypto';
import { network, trustedHeader } from '@/server/guest/shared';

import { envConfigs } from '@/config';
import { getAdminPanelPath } from '@/config/admin-panel';
import {
  crawlerHealth,
  enqueueCrawlerEvent,
} from '@/modules/traffic/crawler-storage';
import { recordServerVisit } from '@/modules/traffic/service';
import {
  hasPathPrefix,
  INTERNAL_ADMIN_PATH,
  isRetiredAdminPath,
} from '@/lib/admin-panel-path';
import { normalizeCountryCode } from '@/lib/cookie';
import { safeCrawlerEvent } from '@/lib/crawler-event';
import { trafficSourceHost, trafficUtmSource } from '@/lib/traffic-attribution';
import {
  classifyServerTraffic,
  detectDeviceType,
  isTrafficDiscoveryPath,
  normalizeTrafficPathGroup,
  trafficScannerPath,
} from '@/lib/traffic-classifier';

import { geoProviderProof } from './geo-verifier';
import { googlebotMatches } from './googlebot-verifier';

const WINDOW_MS = 60_000;
const RISK_TTL = 10 * WINDOW_MS;
const MAX_NETWORKS = 5_000;
const SCAN_LIMIT = 3;
const REQUEST_LIMIT = 120;
const MAX_TIMESTAMPS = REQUEST_LIMIT + 1;
type NetworkWindow = {
  requests: number[];
  scans: number[];
  automatedUntil: number;
};
const windows = new Map<string, NetworkWindow>();

function edgeContext(headers: Headers) {
  const configured = process.env.TRAFFIC_EDGE_SECRET;
  const received = headers.get('x-traffic-edge-secret');
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const edgeTrusted = !!(
    configured &&
    received &&
    timingSafeEqual(digest(configured), digest(received))
  );
  const verified = edgeTrusted
    ? (
        headers.get('x-cf-verified-bot') ??
        headers.get('x-traffic-verified-bot')
      )?.toLowerCase()
    : undefined;
  const value = edgeTrusted
    ? (headers.get('x-cf-asn') ?? headers.get('x-traffic-asn'))?.trim()
    : undefined;
  const asn = value && /^\d{1,10}$/.test(value) ? Number(value) : 0;
  return {
    edgeTrusted,
    cfVerifiedBot:
      verified === 'true' || verified === '1'
        ? true
        : verified === 'false' || verified === '0'
          ? false
          : undefined,
    asn: asn <= 4_294_967_295 ? asn : 0,
  };
}

export function trafficNetworkHash(request: Request): string {
  try {
    // Keep the same HMAC namespace and IPv6 /64 rule as guest limits.
    if (trustedHeader()) return network(request);
    if (edgeContext(request.headers).edgeTrusted)
      return network(request, 'cf-connecting-ip');
  } catch {
    // A missing signing secret or untrusted network only disables correlation.
  }
  return '';
}

function trimWindow(entries: number[], now: number) {
  while (entries.length && entries[0] <= now - WINDOW_MS) entries.shift();
}

function observeNetwork(hash: string, automated: boolean, scan: boolean) {
  if (!hash) return;
  const now = Date.now();
  const window = windows.get(hash) ?? {
    requests: [],
    scans: [],
    automatedUntil: 0,
  };
  trimWindow(window.requests, now);
  trimWindow(window.scans, now);
  if (window.requests.length < MAX_TIMESTAMPS) window.requests.push(now);
  if (scan && window.scans.length < SCAN_LIMIT) window.scans.push(now);
  if (automated && !scan) window.automatedUntil = now + RISK_TTL;
  windows.delete(hash);
  if (windows.size >= MAX_NETWORKS) {
    const oldest = windows.keys().next().value;
    if (oldest) windows.delete(oldest);
  }
  windows.set(hash, window);
}

export function getNetworkRiskSignal(networkHash: string) {
  const window = windows.get(networkHash);
  if (!window) return { highRisk: false };
  const now = Date.now();
  trimWindow(window.requests, now);
  trimWindow(window.scans, now);
  const highRisk =
    window.automatedUntil > now ||
    window.scans.length >= SCAN_LIMIT ||
    window.requests.length >= REQUEST_LIMIT;
  if (!highRisk && !window.requests.length) windows.delete(networkHash);
  return { highRisk };
}

function isExcluded(pathname: string) {
  let path = pathname.toLowerCase();
  try {
    for (let i = 0; i < 3 && /%[\da-f]{2}/.test(path); i++)
      path = decodeURIComponent(path);
  } catch {
    return true;
  }
  path = path
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/(?:zh|en)(?=\/|$)/, '');
  const panel = getAdminPanelPath();
  return (
    [
      '/_build',
      '/_serverfn',
      '/assets',
      '/imgs',
      '/api',
      '/dev',
      INTERNAL_ADMIN_PATH,
      panel,
    ].some((prefix) => hasPathPrefix(path, prefix)) ||
    isRetiredAdminPath(path, panel)
  );
}

export function trafficSamplePath(pathname: string) {
  // Only cache public route names. Dynamic slugs and unrecognized paths can
  // contain prompt text, account IDs, or raw addresses.
  return normalizeTrafficPathGroup(pathname);
}

type ObservationTiming = {
  observedAtMs: number;
  durationMs: number;
};

type ObservationRequest = Request & {
  waitUntil?: (work: Promise<void>) => void;
};

async function writeCrawlerObservation(
  event: NonNullable<ReturnType<typeof safeCrawlerEvent>>,
  request: Request,
  userAgent: string,
  edgeTrusted: boolean
) {
  try {
    if (event.family === 'googlebot' && event.proof === 'edge_bot') {
      const matched = await googlebotMatches(request.headers, userAgent);
      await enqueueCrawlerEvent(
        matched ? { ...event, proof: 'google_verified' } : event
      );
      return;
    }
    const proof = await geoProviderProof(
      event.family,
      request.headers,
      edgeTrusted
    ).catch(() => undefined);
    await enqueueCrawlerEvent(proof ? { ...event, proof } : event);
  } catch {
    // Optional collection must not affect application requests.
  }
}

export async function observeServerRequest(
  request: ObservationRequest,
  response: Response,
  timing?: ObservationTiming
): Promise<void> {
  let crawlerWrite: Promise<void> | undefined;
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') return;
    const url = new URL(request.url);
    if (isExcluded(url.pathname)) return;
    const scanPath = trafficScannerPath(url.pathname);
    const path = trafficSamplePath(url.pathname);
    const html =
      response.headers
        .get('content-type')
        ?.split(';', 1)[0]
        .trim()
        .toLowerCase() === 'text/html';
    const redirect =
      response.status >= 300 && response.status < 400 && path !== '/other';
    const recordVisit =
      html ||
      redirect ||
      isTrafficDiscoveryPath(path) ||
      (!!scanPath && response.status === 404);
    const crawler = crawlerHealth();
    const recordCrawler = crawler.enabled && crawler.host === url.host;
    if (!recordVisit && !recordCrawler) return;
    const edge = edgeContext(request.headers);
    const userAgent = request.headers.get('user-agent') ?? '';
    const classification = classifyServerTraffic({
      pathname: url.pathname,
      userAgent,
      headers: request.headers,
      ...edge,
    });
    if (recordCrawler) {
      const event = safeCrawlerEvent({
        ...edge,
        configuredHost: crawler.host,
        requestHost: url.host,
        pathname: url.pathname,
        hasQuery: request.url.split('#', 1)[0].includes('?'),
        observedAtMs: timing?.observedAtMs ?? Date.now(),
        durationMs: timing?.durationMs,
        method: request.method,
        statusCode: response.status,
        isHtml: html,
        classification,
      });
      if (event) {
        crawlerWrite = writeCrawlerObservation(
          event,
          request,
          userAgent,
          edge.edgeTrusted
        );
      }
    }
    if (!recordVisit) return;
    const networkHash = trafficNetworkHash(request);
    observeNetwork(
      networkHash,
      classification.trafficClass === 'bot_automated',
      !!scanPath
    );
    const ownHosts = [url.hostname, new URL(envConfigs.app_url).hostname];
    const utmSource = trafficUtmSource(url.searchParams.get('utm_source'));
    await recordServerVisit({
      ...classification,
      networkHash,
      path: scanPath ?? (response.status === 404 ? '/not-found' : path),
      pathGroup: response.status === 404 ? '/not-found' : path,
      statusCode: response.status,
      country: edge.edgeTrusted
        ? normalizeCountryCode(request.headers.get('cf-ipcountry'))
        : '',
      asn: edge.asn,
      sourceHost: trafficSourceHost(
        request.headers.get('referer'),
        utmSource,
        ownHosts,
        { classifyInternal: true }
      ),
      utmSource,
      deviceType: classification.trafficClass.startsWith('bot_')
        ? 'bot'
        : detectDeviceType(userAgent),
    });
  } catch {
    // No failure in metrics collection may change an application response.
  } finally {
    if (crawlerWrite) {
      try {
        if (request.waitUntil) {
          request.waitUntil(crawlerWrite);
          crawlerWrite = undefined;
        }
      } catch {
        // An unavailable adapter hook falls back to awaiting within this request.
      }
      await crawlerWrite;
    }
  }
}
