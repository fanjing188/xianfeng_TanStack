import { geoReferral } from './geo';
import type { TrafficRange } from './traffic-types';

const engines = {
  'google.com': 'Google',
  'google.co.uk': 'Google',
  'google.co.jp': 'Google',
  'google.de': 'Google',
  'google.fr': 'Google',
  'google.ca': 'Google',
  'google.com.au': 'Google',
  'google.co.in': 'Google',
  'bing.com': 'Bing',
  'search.yahoo.com': 'Yahoo',
  'duckduckgo.com': 'DuckDuckGo',
  'baidu.com': 'Baidu',
  'yandex.com': 'Yandex',
  'yandex.ru': 'Yandex',
};
const networks = {
  'facebook.com': 'Facebook',
  'instagram.com': 'Instagram',
  'linkedin.com': 'LinkedIn',
  'reddit.com': 'Reddit',
  'x.com': 'X',
  't.co': 'X',
  'twitter.com': 'X',
  'youtube.com': 'YouTube',
  'youtu.be': 'YouTube',
  'tiktok.com': 'TikTok',
  'pinterest.com': 'Pinterest',
};
const directories = {
  'producthunt.com': 'Product Hunt',
  'toolify.ai': 'Toolify',
  'futurepedia.io': 'Futurepedia',
  'medium.com': 'Medium',
  'news.ycombinator.com': 'Hacker News',
  'github.com': 'GitHub',
};
export const channelKeys = [
  'search',
  'ai',
  'social',
  'referral',
  'email',
  'internal',
  'unknown',
] as const;
export type Channel = (typeof channelKeys)[number];
function match(host: string, known: Record<string, string>) {
  return Object.entries(known).find(
    ([domain]) => host === domain || host.endsWith('.' + domain)
  )?.[1];
}
// The stored value can also be a normalized campaign source, not proof of a click or a payment.
export function sourceInfo(value: string): { channel: Channel; label: string } {
  if (value === 'internal') return { channel: 'internal', label: 'internal' };
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '');
  if (!host || host === 'direct' || host === '(direct)')
    return { channel: 'unknown', label: '' };
  if (host === 'email' || host === 'newsletter')
    return { channel: 'email', label: host };
  const ai = geoReferral(host);
  if (ai) return { channel: 'ai', label: ai };
  const search = match(host, engines);
  if (search) return { channel: 'search', label: search };
  const social = match(host, networks);
  if (social) return { channel: 'social', label: social };
  return { channel: 'referral', label: match(host, directories) ?? host };
}
export function channelSeries(
  rows: readonly { bucket: string; sourceHost: string; humanTotal: number }[],
  range: TrafficRange
) {
  const points = new Map<
    string,
    { bucket: string } & Record<Channel, number>
  >();
  for (const row of rows) {
    const bucket =
      range === 'today' || range === '24h'
        ? row.bucket
        : row.bucket.slice(0, 10);
    const point = points.get(bucket) ?? {
      bucket,
      search: 0,
      ai: 0,
      social: 0,
      referral: 0,
      email: 0,
      internal: 0,
      unknown: 0,
    };
    point[sourceInfo(row.sourceHost).channel] += row.humanTotal;
    points.set(bucket, point);
  }
  return [...points.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
}
