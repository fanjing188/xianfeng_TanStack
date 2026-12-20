import { BlockList, isIP } from 'node:net';
import { z } from 'zod';

const claudeFeed = 'https://claude.com/crawling/bots.json';
const feeds = new Map([
  ['oai-searchbot', 'https://openai.com/searchbot.json'],
  ['gptbot', 'https://openai.com/gptbot.json'],
  ['chatgpt-user', 'https://openai.com/chatgpt-user.json'],
  ['claudebot', claudeFeed],
  ['claude-searchbot', claudeFeed],
  ['claude-user', claudeFeed],
  ['perplexitybot', 'https://www.perplexity.ai/perplexitybot.json'],
  ['perplexity-user', 'https://www.perplexity.ai/perplexity-user.json'],
]);
const enabled = () => process.env.TRAFFIC_GEO_VERIFY === 'true';
const FRESH_MS = 12 * 60 * 60_000;
const RETRY_MS = 15 * 60_000;
const MAX_FEED_BYTES = 256 * 1024;
const mappedV4 = new BlockList();
mappedV4.addSubnet('::ffff:0:0', 96, 'ipv6');

function ipVersion(ip: string) {
  if (ip.includes('%')) return 0;
  const version = isIP(ip);
  return version === 6 && (ip.includes('.') || mappedV4.check(ip, 'ipv6'))
    ? 0
    : version;
}
const schema = z.object({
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

function compileRanges(input: unknown) {
  const parsed = schema.parse(input);
  const ranges = new Map<number, BlockList>();
  for (const item of parsed.prefixes) {
    const v4 = 'ipv4Prefix' in item;
    const version = v4 ? 4 : 6;
    const cidr = v4 ? item.ipv4Prefix : item.ipv6Prefix;
    const match = /^([0-9a-f:.]+)\/(\d{1,3})$/i.exec(cidr);
    if (!match || ipVersion(match[1]) !== version) throw new Error();
    const bits = Number(match[2]);
    if (v4 ? bits < 16 || bits > 32 : bits < 32 || bits > 128)
      throw new Error();
    const list = ranges.get(version) ?? new BlockList();
    list.addSubnet(match[1], bits, v4 ? 'ipv4' : 'ipv6');
    ranges.set(version, list);
  }
  return ranges;
}

type Snapshot = {
  ranges: ReturnType<typeof compileRanges>;
  updatedAt: number;
};
type Cache = {
  snapshot?: Snapshot;
  loading?: Promise<void>;
  error?: boolean;
  retryAt: number;
};
const cache = new Map<string, Cache>(
  [...new Set(feeds.values())].map((url) => [url, { retryAt: 0 }])
);

async function readFeed(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) throw new Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      size += value.byteLength;
      if (size > MAX_FEED_BYTES) throw new Error();
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function refresh(url: string, entry: Cache) {
  const response = await fetch(url, {
    redirect: 'error',
    credentials: 'omit',
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(3000),
  });
  const ranges = compileRanges(await readFeed(response));
  const updatedAt = Date.now();
  entry.snapshot = { ranges, updatedAt };
  entry.error = false;
  entry.retryAt = updatedAt + FRESH_MS;
}

function isFresh(snapshot: Snapshot, now: number) {
  return now >= snapshot.updatedAt && now - snapshot.updatedAt < FRESH_MS;
}

type ProviderProof = 'provider_verified' | 'provider_mismatch';

export async function geoProviderProof(
  family: string,
  headers: Headers,
  edgeTrusted: boolean
): Promise<ProviderProof | undefined> {
  if (!enabled() || !edgeTrusted) return;
  const url = feeds.get(family);
  if (!url) return;
  const ip = headers.get('cf-connecting-ip');
  if (!ip) return;
  const version = ipVersion(ip);
  if (!version) return;
  const entry = cache.get(url)!;
  if (!entry.loading && Date.now() >= entry.retryAt) {
    entry.loading = refresh(url, entry)
      .catch(() => {
        entry.error = true;
        entry.retryAt = Date.now() + RETRY_MS;
      })
      .finally(() => {
        entry.loading = undefined;
      });
  }
  if (entry.loading) await entry.loading;
  const snapshot = entry.snapshot;
  if (!enabled() || entry.error || !snapshot || !isFresh(snapshot, Date.now()))
    return;
  const ranges = snapshot.ranges.get(version);
  if (!ranges) return;
  const match = ranges.check(ip, version === 4 ? 'ipv4' : 'ipv6');
  return match ? 'provider_verified' : 'provider_mismatch';
}

export function geoFeedHealth(): {
  family: string;
  state: string;
  updatedAt: string | null;
}[] {
  const now = Date.now();
  const active = enabled();
  return [...feeds].map(([family, url]) => {
    const { snapshot, error } = cache.get(url)!;
    const state = !active
      ? 'off'
      : error
        ? 'error'
        : !snapshot
          ? 'idle'
          : isFresh(snapshot, now)
            ? 'fresh'
            : 'stale';
    return {
      family,
      state,
      updatedAt:
        active && snapshot ? new Date(snapshot.updatedAt).toISOString() : null,
    };
  });
}
