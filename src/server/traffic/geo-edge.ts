import { z } from 'zod';

import { envConfigs } from '@/config';
import { edgeAgents, type EdgeReport } from '@/lib/geo-edge';

const common = `query GeoEdge($zone: String!, $host: String!, $ua: String!, $start: Time!, $end: Time!) {
 viewer { zones(filter: {zoneTag: $zone}) {`;
const filter = `datetime_geq: $start, datetime_lt: $end, clientRequestHTTPHost: $host, userAgent_like: $ua`;
const traffic = `${common} rows: httpRequestsAdaptiveGroups(limit: 1000, filter: {${filter}, requestSource: "eyeball"}) { count dimensions { edgeResponseStatus cacheStatus } } } } }`;
const firewall = `${common} rows: firewallEventsAdaptiveGroups(limit: 1000, filter: {${filter}}) { count dimensions { action } } } } }`;
const rowsSchema = z.object({
  errors: z.array(z.unknown()).max(0).nullish(),
  data: z.object({
    viewer: z.object({
      zones: z
        .array(
          z.object({
            rows: z
              .array(
                z.object({
                  count: z.number().int().nonnegative(),
                  dimensions: z.object({
                    cacheStatus: z.string().optional(),
                    edgeResponseStatus: z.number().int().optional(),
                    action: z.string().optional(),
                  }),
                })
              )
              .max(999),
          })
        )
        .length(1),
    }),
  }),
});

type Settings = { zone: string; token: string; host: string };

function validEdgeSettings({ zone, token, host }: Settings) {
  return (
    /^[a-f0-9]{32}$/i.test(zone) &&
    /^[a-z0-9_-]+$/i.test(token) &&
    host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(
      host
    )
  );
}

function edgeSettings(): Settings {
  let host = '';
  try {
    const url = new URL(envConfigs.app_url);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      host = url.hostname;
    }
  } catch {
    /* fail closed */
  }
  return {
    host,
    zone: process.env.TRAFFIC_CF_ZONE_ID ?? '',
    token: process.env.TRAFFIC_CF_ANALYTICS_TOKEN ?? '',
  };
}

export function isEdgeConfigured(): boolean {
  return validEdgeSettings(edgeSettings());
}

export function createEdgeReader(
  { zone, token, host }: Settings,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch
) {
  const configured = validEdgeSettings({ zone, token, host });
  const cache = new Map<
    string,
    { expires: number; result: Promise<EdgeReport> }
  >();
  return async (family: string): Promise<EdgeReport> => {
    const ua = edgeAgents.find((name) => name.toLowerCase() === family);
    const now = Date.now();
    const until = new Date(now).toISOString(),
      since = new Date(now - 86400000).toISOString();
    const base: EdgeReport = {
      state: 'off',
      family,
      since,
      until,
      requests: null,
      hits: null,
      denied: null,
      blocks: null,
      challenges: null,
    };
    if (!ua || !configured) return base;
    const entry = cache.get(family);
    if (entry && entry.expires > now) return entry.result;
    async function queryRows(query: string) {
      try {
        const response = await request(
          'https://api.cloudflare.com/client/v4/graphql',
          {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              query,
              variables: {
                zone,
                host,
                ua: `%${ua}%`,
                start: since,
                end: until,
              },
            }),
          }
        );
        if (!response.ok) return null;
        const parsed = rowsSchema.safeParse(await response.json());
        return parsed.success ? parsed.data.data.viewer.zones[0].rows : null;
      } catch {
        return null;
      }
    }
    const result = Promise.all([queryRows(traffic), queryRows(firewall)]).then(
      ([http, waf]): EdgeReport => {
        const validHttp = http?.every(
          (r) =>
            r.dimensions.edgeResponseStatus !== undefined &&
            r.dimensions.cacheStatus !== undefined
        );
        const validWaf = waf?.every((r) => !!r.dimensions.action);
        if (http && validHttp) {
          base.requests = http.reduce((n, r) => n + r.count, 0);
          base.hits = http.reduce(
            (n, r) =>
              n +
              (r.dimensions.cacheStatus?.toLowerCase() === 'hit' ? r.count : 0),
            0
          );
          base.denied = http.reduce(
            (n, r) =>
              n +
              ([403, 429].includes(r.dimensions.edgeResponseStatus!)
                ? r.count
                : 0),
            0
          );
        }
        if (waf && validWaf) {
          base.blocks = waf.reduce(
            (n, r) => n + (r.dimensions.action === 'block' ? r.count : 0),
            0
          );
          base.challenges = waf.reduce(
            (n, r) =>
              n +
              (['challenge', 'js_challenge', 'managed_challenge'].includes(
                r.dimensions.action!
              )
                ? r.count
                : 0),
            0
          );
        }
        base.state =
          validHttp && validWaf
            ? 'ready'
            : validHttp || validWaf
              ? 'partial'
              : 'unavailable';
        return base;
      }
    );
    cache.set(family, { expires: now + 300000, result });
    return result;
  };
}

let reader: ReturnType<typeof createEdgeReader> | undefined;
export function edgeReport(family: string) {
  reader ??= createEdgeReader(edgeSettings());
  return reader(family);
}
