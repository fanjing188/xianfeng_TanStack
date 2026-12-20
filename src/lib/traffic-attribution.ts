// Only known campaign sources are persisted by the traffic collector. An
// arbitrary utm_source can contain an email, token, or other visitor input.
const campaignSources: Record<string, string> = {
  google: 'google.com',
  bing: 'bing.com',
  duckduckgo: 'duckduckgo.com',
  baidu: 'baidu.com',
  facebook: 'facebook.com',
  instagram: 'instagram.com',
  linkedin: 'linkedin.com',
  reddit: 'reddit.com',
  twitter: 'x.com',
  x: 'x.com',
  youtube: 'youtube.com',
  tiktok: 'tiktok.com',
  chatgpt: 'chatgpt.com',
  'chatgpt.com': 'chatgpt.com',
  gemini: 'gemini.google.com',
  copilot: 'copilot.microsoft.com',
  grok: 'grok.com',
  deepseek: 'chat.deepseek.com',
  doubao: 'doubao.com',
  kimi: 'kimi.com',
  perplexity: 'perplexity.ai',
  claude: 'claude.ai',
  newsletter: 'newsletter',
  email: 'email',
};

export function trafficUtmSource(value?: string | null): string {
  const source = value?.trim().toLowerCase() ?? '';
  return Object.hasOwn(campaignSources, source) ? source : '';
}

export function trafficSourceHost(
  referrer?: string | null,
  utmSource?: string | null,
  ownHosts: readonly string[] = [],
  // Only page collection records internal navigation. Signup and order
  // attribution treat same-site referrers as missing external evidence.
  { classifyInternal = false }: { classifyInternal?: boolean } = {}
): string {
  const utm = trafficUtmSource(utmSource);
  if (utm) return campaignSources[utm];
  if (!referrer) return '';
  try {
    const url = new URL(referrer);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return '';
    const host = url.hostname
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/\.$/, '');
    if (
      ownHosts.some(
        (own) =>
          own
            .toLowerCase()
            .replace(/^www\./, '')
            .replace(/\.$/, '') === host
      )
    )
      return classifyInternal ? 'internal' : '';
    // Require a DNS hostname ending in a letter-only or IDN suffix. Exclude
    // raw addresses and private single-label names from stored attribution.
    return host.length <= 100 &&
      /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+(?:[a-z]{2,63}|xn--[a-z\d-]{2,59})$/.test(
        host
      )
      ? host
      : '';
  } catch {
    return '';
  }
}
