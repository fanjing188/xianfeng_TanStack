import { pageInventory } from './crawler-report';
import {
  normalizeTrafficPathGroup,
  trafficDiscoveryPaths,
  type TrafficClassification,
} from './traffic-classifier';

const standalonePaths = new Map<string, string[]>();
const exactPaths = new Map<string, 'page' | 'discovery'>();
for (const [paths, kind] of [
  [pageInventory().map(({ path }) => path), 'page'],
  [trafficDiscoveryPaths, 'discovery'],
] as const) {
  for (const path of paths) {
    const exactAliases: string[] = [];
    for (const locale of ['', '/en', '/zh']) {
      const bare = locale + (path === '/' ? '' : path);
      exactPaths.set(bare || '/', kind);
      exactPaths.set(bare + '/', kind);
      exactAliases.push(bare || '/', bare + '/');
    }
    if (kind === 'page' && normalizeTrafficPathGroup(path) !== path) {
      standalonePaths.set(path, exactAliases);
    }
  }
}

export function crawlerEventPathsInTrafficGroup(group: string) {
  const exact = standalonePaths.get(group);
  if (exact) return exact;
  return [
    group,
    ...[...exactPaths.keys()].filter(
      (path) => path !== group && normalizeTrafficPathGroup(path) === group
    ),
  ];
}

export const crawlerDiscoveryEventPaths = [...exactPaths]
  .filter(([, kind]) => kind === 'discovery')
  .map(([path]) => path);

type CrawlerInput = {
  observedAtMs: number;
  configuredHost: string;
  requestHost: string;
  pathname: string;
  method: string;
  hasQuery: boolean;
  statusCode: number;
  durationMs?: number;
  isHtml: boolean;
  edgeTrusted?: boolean;
  cfVerifiedBot?: boolean;
  // The classifier emits hard-coded family identifiers, never the raw UA.
  classification: Pick<TrafficClassification, 'trafficClass' | 'botFamily'>;
};

export function safeCrawlerEvent(input: CrawlerInput) {
  const { method, statusCode, pathname, classification, durationMs } = input;
  if (
    !input.configuredHost ||
    input.requestHost !== input.configuredHost ||
    (method !== 'GET' && method !== 'HEAD') ||
    (classification.trafficClass !== 'bot_search' &&
      classification.trafficClass !== 'bot_ai') ||
    classification.botFamily === 'google-extended' ||
    (input.edgeTrusted &&
      input.cfVerifiedBot === false &&
      /^(googlebot|bingbot)$/.test(classification.botFamily)) ||
    !Number.isInteger(statusCode) ||
    statusCode < 100 ||
    statusCode > 599
  )
    return null;
  const observedAt = new Date(input.observedAtMs);
  if (
    !Number.isFinite(observedAt.getTime()) ||
    observedAt.getUTCFullYear() < 0 ||
    observedAt.getUTCFullYear() > 9999
  )
    return null;
  const kind = exactPaths.get(pathname);
  return {
    observedAt: observedAt.toISOString(),
    host: input.configuredHost,
    safePath: kind ? pathname : normalizeTrafficPathGroup(pathname),
    hasQuery: input.hasQuery ? 1 : 0,
    kind: kind ?? 'group',
    family: classification.botFamily,
    // Only the server can upgrade this after checking the official IP ranges.
    proof: input.edgeTrusted && input.cfVerifiedBot ? 'edge_bot' : 'ua_only',
    method,
    statusCode,
    durationMs:
      durationMs !== undefined &&
      Number.isFinite(durationMs) &&
      durationMs >= 0 &&
      durationMs <= 2_147_483_647
        ? Math.round(durationMs)
        : null,
    isHtml: input.isHtml ? 1 : 0,
  } as const;
}
