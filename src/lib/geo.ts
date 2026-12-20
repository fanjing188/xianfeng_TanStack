import type { CrawlerEvent } from './crawler-types';

export const geoPlatforms = [
  'OpenAI',
  'Claude',
  'Perplexity',
  'Google',
  'Bing',
  'Meta',
  'Common Crawl',
  'ByteDance',
  'Other',
] as const;
export const geoPurposes = ['search', 'user', 'training', 'other'] as const;
export type GeoPurpose = (typeof geoPurposes)[number];
const families: Record<
  string,
  { platform: (typeof geoPlatforms)[number]; purpose: GeoPurpose }
> = {
  'oai-searchbot': { platform: 'OpenAI', purpose: 'search' },
  'chatgpt-user': { platform: 'OpenAI', purpose: 'user' },
  gptbot: { platform: 'OpenAI', purpose: 'training' },
  'claude-searchbot': { platform: 'Claude', purpose: 'search' },
  'claude-user': { platform: 'Claude', purpose: 'user' },
  claudebot: { platform: 'Claude', purpose: 'training' },
  'claude-web': { platform: 'Claude', purpose: 'other' },
  'anthropic-ai': { platform: 'Claude', purpose: 'other' },
  perplexitybot: { platform: 'Perplexity', purpose: 'search' },
  'perplexity-user': { platform: 'Perplexity', purpose: 'user' },
  googlebot: { platform: 'Google', purpose: 'search' },
  bingbot: { platform: 'Bing', purpose: 'search' },
  'meta-externalagent': { platform: 'Meta', purpose: 'training' },
  ccbot: { platform: 'Common Crawl', purpose: 'training' },
  bytespider: { platform: 'ByteDance', purpose: 'training' },
};
export const geoFamilies = Object.keys(families);
export function geoBot(family: string) {
  const key = family.toLowerCase();
  return Object.hasOwn(families, key) ? families[key] : undefined;
}
const referrers = new Map([
  ['chatgpt.com', 'ChatGPT'],
  ['chat.openai.com', 'ChatGPT'],
  ['claude.ai', 'Claude'],
  ['perplexity.ai', 'Perplexity'],
  ['gemini.google.com', 'Gemini'],
  ['copilot.microsoft.com', 'Copilot'],
  ['grok.com', 'Grok'],
  ['chat.deepseek.com', 'DeepSeek'],
  ['doubao.com', 'Doubao'],
  ['kimi.com', 'Kimi'],
  ['kimi.moonshot.cn', 'Kimi'],
]);
export function geoReferral(host: string) {
  return referrers.get(
    host
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/\.$/, '')
  );
}
export type GeoQuery = {
  range?: string;
  from?: string;
  to?: string;
  asOf?: string;
  family?: string;
  group?: string;
  platform?: string;
  purpose?: string;
  status?: string;
  page?: number;
  pageSize?: number;
};
export type GeoRow = {
  path: string;
  family: string;
  platform: string;
  purpose: string;
  requests: number;
  errors: number;
  lastHour: string;
};
export type GeoReport = {
  since: string;
  until: string;
  asOf: string;
  host: string;
  enabled: boolean;
  detailSince: string;
  edgeConfigured?: boolean;
  rows: GeoRow[];
  previous: GeoRow[];
  referrals: {
    platform: string;
    path: string;
    visitors: number;
    engaged: number;
  }[];
  hours: { hour: number; requests: number }[];
  items: CrawlerEvent[];
  total: number;
  page: number;
  pageSize: number;
  alerts: { code: string; path: string; family: string }[];
  feeds: { family: string; state: string; updatedAt: string | null }[];
  revisits: {
    path: string;
    family: string;
    count: number;
    medianMs: number | null;
    last: string;
    releaseAt: string | null;
    firstAfter: string | null;
  }[];
};
