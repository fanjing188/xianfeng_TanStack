export const PRIVATE_CONFIG_KEYS = [
  'traffic_google_gsc_secret',
  'traffic_google_ga4_secret',
] as const;

const privateKeys: ReadonlySet<string> = new Set(PRIVATE_CONFIG_KEYS);

// MySQL collations can treat case and accent variants as equal.
export function normalizeConfigKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .trim()
    .toLowerCase();
}

export function isPrivateConfigKey(name: string): boolean {
  return privateKeys.has(normalizeConfigKey(name));
}
