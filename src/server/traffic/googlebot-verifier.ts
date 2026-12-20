import { BlockList, isIP } from 'node:net';
import { z } from 'zod';

const googleFeed =
  'https://developers.google.com/static/crawling/ipranges/common-crawlers.json';
let cached: ReturnType<typeof compileGoogleRanges> = null;
let loading: Promise<void> | undefined;
let retryAt = 0;
let updatedAt: string | null = null;
let expiresAt = 0;
let failed = false;

export function googleFeedHealth() {
  const state =
    process.env.TRAFFIC_GOOGLEBOT_VERIFY !== 'true'
      ? 'off'
      : updatedAt && Date.now() >= expiresAt
        ? 'stale'
        : failed
          ? 'error'
          : updatedAt
            ? 'fresh'
            : 'idle';
  return { family: 'googlebot', state, updatedAt };
}

async function refresh() {
  retryAt = Date.now() + 15 * 60_000;
  const response = await fetch(googleFeed, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok || !response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '',
    bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 262144) {
      await reader.cancel();
      return;
    }
    text += decoder.decode(value, { stream: true });
  }
  const snapshot = JSON.parse(text + decoder.decode());
  const next = compileGoogleRanges(snapshot, Date.now());
  if (next) {
    cached = next;
    expiresAt = Date.parse(snapshot.creationTime.replace(/Z?$/, 'Z')) + 7 * day;
    updatedAt = new Date().toISOString();
    retryAt = Date.now() + 12 * 3600_000;
    return true;
  }
}

// Only called after the response, with an authenticated edge bot signal.
export async function googlebotMatches(headers: Headers, ua: string) {
  if (process.env.TRAFFIC_GOOGLEBOT_VERIFY !== 'true') return false;
  const ip = headers.get('cf-connecting-ip');
  if (!ip || !isIP(ip)) return false;
  try {
    if (!loading && Date.now() >= retryAt)
      loading = refresh()
        .then((ok) => {
          failed = !ok;
        })
        .catch(() => {
          failed = true;
        })
        .finally(() => {
          loading = undefined;
        });
    if (loading) await loading;
    return cached?.(ip, ua, Date.now()) ?? false;
  } catch {
    return false;
  }
}

const feed = z.object({
  creationTime: z
    .string()
    .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z?$/),
  prefixes: z
    .array(
      z.union([
        z.strictObject({ ipv4Prefix: z.string() }),
        z.strictObject({ ipv6Prefix: z.string() }),
      ])
    )
    .min(1)
    .max(4096),
});
const day = 86400000;
export function compileGoogleRanges(input: unknown, now: number) {
  const data = feed.safeParse(input);
  if (!data.success) return null;
  const { creationTime, prefixes } = data.data;
  const created = Date.parse(creationTime.replace(/Z?$/, 'Z'));
  const fresh = (at: number) => created <= at && at - created < 7 * day;
  if (!fresh(now)) return null;
  const ranges = new BlockList();
  for (const item of prefixes) {
    const v4 = 'ipv4Prefix' in item;
    const cidr = v4 ? item.ipv4Prefix : item.ipv6Prefix;
    const match = /^([0-9a-f:.]+)\/(\d{1,3})$/i.exec(cidr);
    if (!match || isIP(match[1]) !== (v4 ? 4 : 6)) return null;
    const bits = Number(match[2]);
    if (v4 ? bits < 24 || bits > 32 : bits < 48 || bits > 128) return null;
    ranges.addSubnet(match[1], bits, v4 ? 'ipv4' : 'ipv6');
  }
  return (ip: string, ua: string, at: number) => {
    if (
      !fresh(at) ||
      ip.includes('%') ||
      (ip.includes(':') && ip.includes('.')) ||
      !/(?:^|[\s;(])Googlebot\/2\.1(?=$|[\s;)])/i.test(ua) ||
      /Googlebot-|Google-InspectionTool|GoogleOther|AdsBot|Storebot|Mediapartners/i.test(
        ua
      )
    )
      return false;
    const version = isIP(ip);
    return !!version && ranges.check(ip, version === 4 ? 'ipv4' : 'ipv6');
  };
}
