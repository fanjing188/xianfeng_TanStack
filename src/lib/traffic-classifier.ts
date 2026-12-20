import { trafficPages } from '@/product/traffic';

import type {
  DeviceType,
  DwellBucket,
  TrafficBeaconPayload,
  TrafficClass,
} from './traffic-types';

export const trafficDiscoveryPaths = [
  '/llms.txt',
  '/llms-full.txt',
  '/sitemap.xml',
  '/robots.txt',
] as const;
const discoveryPaths = new Set<string>(trafficDiscoveryPaths);
const landingPaths = [...trafficPages, ...trafficDiscoveryPaths] as const;

export function isTrafficDiscoveryPath(pathGroup: string) {
  return discoveryPaths.has(pathGroup);
}

export type TrafficPathGroup =
  | (typeof landingPaths)[number]
  | '/blog'
  | '/auth'
  | '/account'
  | '/other'
  | '/not-found';
const publicPaths = new Set<string>(landingPaths);

function normalizedPath(pathname: string) {
  let path = pathname.split(/[?#]/, 1)[0].toLowerCase();
  try {
    // Decode routing aliases while bounding work for hostile encodings.
    for (let i = 0; i < 3 && /%[\da-f]{2}/.test(path); i++)
      path = decodeURIComponent(path);
  } catch {
    return '/not-found';
  }
  return (
    path
      .replace(/\\/g, '/')
      .replace(/\/{2,}/g, '/')
      .replace(/^\/(?:en|zh)(?=\/|$)/, '')
      .replace(/\/+$/, '') || '/'
  );
}

export function normalizeTrafficPathGroup(pathname: string): TrafficPathGroup {
  const path = normalizedPath(pathname);
  if (publicPaths.has(path)) return path as TrafficPathGroup;
  if (/^\/blog(?:\/|$)/.test(path)) return '/blog';
  if (
    /^\/(?:auth|auth-callback|sign-in|sign-up|verify-email|forgot-password|reset-password)(?:\/|$)/.test(
      path
    )
  )
    return '/auth';
  if (/^\/(?:account|settings)(?:\/|$)/.test(path)) return '/account';
  if (/^\/(?:404|not-found)$/.test(path)) return '/not-found';
  return '/other';
}

export function trafficScannerPath(pathname: string): string | undefined {
  const match =
    /\/(\.env|\.git|wp-login(?:\.php)?|wp-admin|xmlrpc\.php|phpmyadmin|actuator|\.aws|\.ssh|server-status)(?:[.\-/]|$)/i.exec(
      normalizedPath(pathname)
    );
  return match && match[1] ? '/' + match[1] : undefined;
}

export function isTrafficScannerPath(pathname: string): boolean {
  return !!trafficScannerPath(pathname);
}

export const aiCrawlerUa =
  /(?:^|[\s;(])(GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-SearchBot|Claude-User|Claude-Web|anthropic-ai|PerplexityBot|Perplexity-User|Applebot-Extended|Bytespider|CCBot|Meta-ExternalAgent)(?:\/[a-z\d._+-]+)?(?=$|[\s;)])/i;
const legacyAiPolicyUa = /(?:^|[\s;(])(Google-Extended)(?=$|[\s;)/])/i;

const bots = [
  [
    'bot_search',
    /(?:^|[^a-z\d_-])(Googlebot|Bingbot|DuckDuckBot|YandexBot|Baiduspider)(?![a-z\d_])/i,
  ],
  ['bot_ai', aiCrawlerUa],
  // Keep compatibility with historical aggregate classification.
  ['bot_ai', legacyAiPolicyUa],
  [
    'bot_preview',
    /(?:^|[^a-z\d_-])(Twitterbot|facebookexternalhit|Slackbot|Discordbot|TelegramBot|WhatsApp|LinkedInBot|AhrefsBot|SemrushBot|MJ12bot|DotBot|UptimeRobot|StatusCake|Pingdom)(?![a-z\d_])/i,
  ],
  [
    'bot_automated',
    /(?:^|[^a-z\d_-])(HeadlessChrome|Playwright|Puppeteer|PhantomJS|Selenium|curl|wget|python-requests|httpx|Go-http-client|Scrapy|axios|node-fetch|Java|libwww)(?![a-z\d_])/i,
  ],
] as const;
const automatedUa = bots[bots.length - 1][1];
const dataCenterAsns = new Set([
  16509, 14618, 15169, 396982, 8075, 14061, 24940, 16276, 45102, 37963, 45090,
  132203, 31898, 63949, 20473, 12876,
]);

export type TrafficReason =
  | 'scanner_path'
  | 'spoofed_search_bot'
  | 'known_bot_ua'
  | 'automated_ua'
  | 'verified_edge_bot'
  | 'missing_user_agent'
  | 'missing_accept_language'
  | 'missing_sec_fetch'
  | 'missing_sec_ch_ua'
  | 'dc_asn'
  | 'awaiting_js_beacon'
  | 'headless'
  | 'rapid_interaction'
  | 'js_interaction'
  | 'js_visible'
  | 'human_verified';

export type TrafficClassification = {
  trafficClass: TrafficClass;
  botFamily: string;
  score: number;
  reasons: TrafficReason[];
};

export type ServerTrafficInput = {
  pathname: string;
  userAgent: string;
  headers: Pick<Headers, 'get'>;
  edgeTrusted?: boolean;
  cfVerifiedBot?: boolean;
  asn?: number;
};

export function classifyServerTraffic(
  input: ServerTrafficInput
): TrafficClassification {
  const { pathname, userAgent, headers } = input;
  if (isTrafficScannerPath(pathname))
    return {
      trafficClass: 'bot_automated',
      botFamily: 'scanner',
      score: 100,
      reasons: ['scanner_path'],
    };
  const reasons: TrafficReason[] = [];
  let score = 0;
  const risk = (reason: TrafficReason, weight: number) => {
    reasons.push(reason);
    score += weight;
  };
  if (input.edgeTrusted && input.asn && dataCenterAsns.has(input.asn))
    risk('dc_asn', 15);

  const automated = automatedUa.exec(userAgent)?.[1].toLowerCase();
  for (const [trafficClass, pattern] of bots) {
    const botFamily = pattern.exec(userAgent)?.[1].toLowerCase();
    if (!botFamily) continue;
    if (
      input.edgeTrusted &&
      input.cfVerifiedBot === false &&
      /^(googlebot|bingbot)$/.test(botFamily)
    )
      return {
        trafficClass: 'bot_automated',
        botFamily: 'spoofed',
        score: 100,
        reasons: [...reasons, 'spoofed_search_bot'],
      };
    if (automated)
      return {
        trafficClass: 'bot_automated',
        botFamily: automated,
        score: 100,
        reasons: [...reasons, 'automated_ua'],
      };
    return {
      trafficClass,
      botFamily,
      score: Math.max(35, score),
      reasons: [...reasons, 'known_bot_ua'],
    };
  }
  if (input.edgeTrusted && input.cfVerifiedBot === true)
    return {
      trafficClass: 'bot_preview',
      botFamily: 'cloudflare-verified',
      score: 35,
      reasons: [...reasons, 'verified_edge_bot'],
    };

  const chrome = /(?:Chrome|Chromium|Edg)\/(\d+)/i.exec(userAgent);
  if (!userAgent) risk('missing_user_agent', 35);
  if (chrome || /(?:Firefox|Safari|FxiOS|CriOS|EdgiOS)\/\d+/i.test(userAgent)) {
    if (!headers.get('accept-language')) risk('missing_accept_language', 20);
    if (chrome && Number(chrome[1]) >= 100) {
      if (!headers.get('sec-fetch-mode') || !headers.get('sec-fetch-dest'))
        risk('missing_sec_fetch', 25);
      if (!headers.get('sec-ch-ua')) risk('missing_sec_ch_ua', 20);
    }
  }
  return {
    trafficClass: 'suspected_bot',
    botFamily: '',
    score,
    reasons: [...reasons, 'awaiting_js_beacon'],
  };
}

export function classifyBeaconUpgrade(
  serverInput: ServerTrafficInput | TrafficClassification,
  beacon: TrafficBeaconPayload
): TrafficClassification {
  const prior =
    'trafficClass' in serverInput
      ? serverInput
      : classifyServerTraffic(serverInput);
  if (prior.trafficClass.startsWith('bot_') && prior.botFamily !== 'headless')
    return prior;
  if (prior.reasons.includes('human_verified')) return prior;
  const reasons = prior.reasons.filter(
    (reason) =>
      ![
        'awaiting_js_beacon',
        'js_visible',
        'js_interaction',
        'rapid_interaction',
        'headless',
      ].includes(reason)
  );
  const interaction =
    beacon.pointerMoved ||
    beacon.scrolled ||
    beacon.keyPressed ||
    beacon.touched ||
    beacon.businessAction;
  if (
    (beacon.webdriver || beacon.outerZero || beacon.softwareWebgl) &&
    !beacon.businessAction
  )
    return {
      trafficClass: 'bot_automated',
      botFamily: 'headless',
      score: 100,
      reasons: [...reasons, 'headless'],
    };
  if (
    interaction &&
    beacon.dwellMs >= 300 &&
    (beacon.businessAction ||
      (beacon.firstInteractionMs ?? beacon.dwellMs) >= 80) &&
    prior.trafficClass !== 'bot_automated'
  )
    return {
      trafficClass: 'human_engaged',
      botFamily: '',
      score: 0,
      reasons: [...reasons, 'js_interaction'],
    };
  if (
    prior.trafficClass === 'human_engaged' ||
    prior.trafficClass === 'bot_automated'
  )
    return prior;
  if (interaction)
    return { ...prior, reasons: [...reasons, 'rapid_interaction'] };
  if (beacon.stage === 'load' && beacon.visible && !beacon.webdriver)
    return {
      trafficClass: 'human_passive',
      botFamily: '',
      score: Math.min(20, prior.score),
      reasons: [...reasons, 'js_visible'],
    };
  return prior;
}

export function bucketDwellMs(ms: number): DwellBucket {
  if (!Number.isFinite(ms) || ms <= 0) return 'none';
  if (ms < 3000) return 'under_3s';
  if (ms < 15000) return '3_15s';
  if (ms < 60000) return '15_60s';
  return 'over_60s';
}

export function detectDeviceType(ua: string): DeviceType {
  if (bots.some(([, pattern]) => pattern.test(ua))) return 'bot';
  if (/iPad|Tablet|Kindle|Silk|Android(?!.*Mobile)/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android/i.test(ua)) return 'mobile';
  if (/Windows|Macintosh|X11|Linux|ChromeOS/i.test(ua)) return 'desktop';
  return 'unknown';
}
