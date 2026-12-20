import { discoveryPages as sitePages } from '@/product/navigation';
import { trafficPages } from '@/product/traffic';

import {
  normalizeTrafficPathGroup,
  trafficDiscoveryPaths,
} from '@/lib/traffic-classifier';
import type { TrafficBotsResponse } from '@/lib/traffic-types';

export const discoveryPaths = trafficDiscoveryPaths;
const publicPaths = [
  ...new Set([...trafficPages, ...sitePages.map(({ path }) => path || '/')]),
];
const pageTitles = new Map(
  sitePages.map(({ path, title }) => [path || '/', title])
);

export function pageInventory() {
  return publicPaths.map(
    (path) =>
      ({
        path,
        title: pageTitles.get(path) ?? path,
        section:
          normalizeTrafficPathGroup(path) !== path
            ? 'unmapped'
            : path === '/pricing'
              ? 'commercial'
              : 'priority',
      }) as const
  );
}

export const unmappedPaths = pageInventory()
  .filter(({ section }) => section === 'unmapped')
  .map(({ path }) => path);

export const crawlerGroups = [
  ...new Set([
    ...pageInventory()
      .filter(({ section }) => section !== 'unmapped')
      .map(({ path }) => path),
    ...discoveryPaths,
    '/not-found',
    '/blog',
    '/other',
  ]),
].sort();

export const isCrawlerFamily = (value: string | undefined): value is string =>
  !!value && /^[a-z0-9_-]{1,64}$/.test(value);

const publicCrawlerPaths = new Set<string>([...publicPaths, ...discoveryPaths]);

export function isEventPath(path: string) {
  return (
    crawlerGroups.includes(path) ||
    (path.length <= 128 &&
      /^\/(?:[a-z0-9-]+(?:\.[a-z]+)?\/)*[a-z0-9-]*(?:\.[a-z]+)?$/.test(path) &&
      publicCrawlerPaths.has(
        path.replace(/^\/(?:en|zh)(?=\/|$)/, '').replace(/\/$/, '') || '/'
      ))
  );
}

export function sampleGroup(path: string) {
  if (!isEventPath(path)) return;
  const canonical =
    path.replace(/^\/(?:en|zh)(?=\/|$)/, '').replace(/\/$/, '') || '/';
  return crawlerGroups.includes(canonical) ? canonical : undefined;
}

export type PageBot = TrafficBotsResponse['pageBots'][number];

export function summarizePage(path: string, bots: readonly PageBot[]) {
  return bots.reduce(
    (row, bot) => {
      row.requests += bot.requests;
      row.status2xx += bot.status2xx;
      row.status3xx += bot.status3xx;
      row.status4xx += bot.status4xx;
      row.status5xx += bot.status5xx;
      row.errors += bot.status4xx + bot.status5xx;
      if (bot.lastHour > row.lastHour) row.lastHour = bot.lastHour;
      return row;
    },
    {
      path,
      bots,
      requests: 0,
      status2xx: 0,
      status3xx: 0,
      status4xx: 0,
      status5xx: 0,
      errors: 0,
      lastHour: '',
    }
  );
}

export function matrix(
  rows: readonly PageBot[],
  family?: string,
  pathTerm?: string
) {
  const byPath = new Map<string, PageBot[]>();
  for (const row of rows) {
    if (family && row.botFamily !== family) continue;
    const bots = byPath.get(row.pathGroup);
    if (bots) bots.push(row);
    else byPath.set(row.pathGroup, [row]);
  }
  const term = pathTerm?.trim().toLowerCase() ?? '';
  return pageInventory()
    .filter(
      ({ path, section }) => section === 'priority' && path.includes(term)
    )
    .map(({ path }) => summarizePage(path, byPath.get(path) ?? []))
    .sort(
      (a, b) =>
        Number(b.status5xx > 0) - Number(a.status5xx > 0) ||
        Number(b.status4xx > 0) - Number(a.status4xx > 0) ||
        Number(a.requests > 0) - Number(b.requests > 0) ||
        b.lastHour.localeCompare(a.lastHour) ||
        a.path.localeCompare(b.path)
    );
}
