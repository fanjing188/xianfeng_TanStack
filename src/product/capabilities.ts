import site from './site.json';

const defaults = {
  siteOps: false,
  trafficAnalytics: false,
  googleTrafficSync: false,
  database: false,
  auth: false,
  admin: false,
  billing: false,
  credits: false,
  ai: false,
  tasks: false,
  adminPosts: false,
  blog: false,
  storage: false,
  tickets: false,
  serverApi: false,
};
export type Capability = keyof typeof defaults;
export type SitePreset = 'legacy' | 'saas' | 'server' | 'light';
const requires: Partial<Record<Capability, Capability[]>> = {
  auth: ['database', 'serverApi'],
  admin: ['auth'],
  siteOps: ['admin'],
  trafficAnalytics: ['database', 'serverApi', 'admin'],
  googleTrafficSync: ['trafficAnalytics'],
  billing: ['auth'],
  credits: ['auth'],
  ai: ['tasks', 'auth', 'serverApi'],
  tasks: ['database'],
  tickets: ['auth'],
  storage: ['auth'],
  adminPosts: ['admin'],
  blog: ['database'],
};
export function resolveCapabilities(config: {
  preset?: string;
  overrides?: Record<string, unknown>;
}) {
  const preset = config.preset ?? 'legacy';
  if (!['legacy', 'saas', 'light', 'server'].includes(preset))
    throw new Error('Unknown site preset: ' + preset);
  const full = preset === 'legacy' || preset === 'saas';
  const flags = { ...defaults };
  for (const key of Object.keys(flags) as Capability[]) flags[key] = full;
  flags.siteOps = false;
  flags.adminPosts = false;
  flags.trafficAnalytics = false;
  flags.googleTrafficSync = false;
  flags.serverApi = preset !== 'light';
  const entries = Object.entries(config.overrides ?? {});
  for (const [key, value] of entries) {
    if (!Object.hasOwn(defaults, key) || typeof value !== 'boolean')
      throw new Error('Invalid capability: ' + key);
    flags[key as Capability] = value;
  }
  for (const key of Object.keys(flags) as Capability[]) {
    if (!flags[key]) continue;
    for (const dependency of requires[key] ?? [])
      if (!flags[dependency]) throw new Error(key + ' requires ' + dependency);
  }
  return Object.freeze({
    ...flags,
    legacy:
      preset === 'legacy' &&
      entries.every(
        ([key]) =>
          key === 'siteOps' ||
          key === 'trafficAnalytics' ||
          key === 'googleTrafficSync'
      ),
  });
}
export const capabilities = resolveCapabilities(site);
