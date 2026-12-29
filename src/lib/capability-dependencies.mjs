// Shared by the application and the dependency-free site scaffold.
export const capabilityDependencies = {
  siteOps: ['admin'],
  trafficAnalytics: ['database', 'serverApi', 'admin'],
  googleTrafficSync: ['trafficAnalytics'],
  database: [],
  auth: ['database', 'serverApi'],
  admin: ['auth'],
  adminMcp: ['admin'],
  adminPosts: ['admin'],
  billing: ['auth'],
  credits: ['auth'],
  ai: ['tasks', 'auth', 'serverApi'],
  tasks: ['database'],
  blog: ['database'],
  storage: ['auth'],
  tickets: ['auth'],
  serverApi: [],
};

/** @typedef {keyof typeof capabilityDependencies} Capability */
const names = /** @type {Capability[]} */ (Object.keys(capabilityDependencies));

/** @param {string[]} requested */
export function expandCapabilities(requested) {
  if (!Array.isArray(requested))
    throw new Error('Expected a list of capabilities in use');
  const enabled = new Set();
  /** @param {string} name */
  function enable(name) {
    if (
      typeof name !== 'string' ||
      !Object.hasOwn(capabilityDependencies, name)
    ) {
      throw new Error(`use 包含未知能力: ${name || '(空)'}`);
    }
    if (enabled.has(name)) return;
    enabled.add(name);
    for (const dependency of capabilityDependencies[
      /** @type {Capability} */ (name)
    ])
      enable(dependency);
  }
  for (const name of requested) enable(name);
  return Object.fromEntries(
    names.filter((name) => enabled.has(name)).map((name) => [name, true])
  );
}

/** @param {{use?: string[], preset?: string, overrides?: Record<string, unknown>, examples?: string[]}} config */
export function resolveCapabilities(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config))
    throw new Error('Invalid site configuration');
  const explicit = Object.hasOwn(config, 'use');
  if (
    explicit &&
    (Object.hasOwn(config, 'preset') || Object.hasOwn(config, 'overrides'))
  )
    throw new Error('Declare use separately from preset/overrides');
  const preset = explicit
    ? 'light'
    : config.preset === undefined
      ? 'legacy'
      : config.preset;
  if (!['legacy', 'saas', 'server', 'light'].includes(preset))
    throw new Error('Unknown site preset: ' + preset);
  const full = preset === 'legacy' || preset === 'saas';
  const selected = explicit ? expandCapabilities(config.use) : {};
  const flags = /** @type {Record<Capability, boolean>} */ (
    Object.fromEntries(
      names.map((name) => [
        name,
        explicit
          ? Object.hasOwn(selected, name)
          : name === 'serverApi'
            ? preset !== 'light'
            : full &&
              ![
                'siteOps',
                'adminPosts',
                'trafficAnalytics',
                'googleTrafficSync',
              ].includes(name),
      ])
    )
  );
  const overrides = config.overrides ?? {};
  if (typeof overrides !== 'object' || Array.isArray(overrides))
    throw new Error('Invalid overrides');
  for (const [key, value] of Object.entries(overrides)) {
    if (
      !Object.hasOwn(capabilityDependencies, key) ||
      typeof value !== 'boolean'
    )
      throw new Error('Invalid capability: ' + key);
    flags[key] = value;
  }
  if (!explicit && !Object.hasOwn(overrides, 'adminMcp'))
    flags.adminMcp = full && flags.admin;
  for (const key of names) {
    if (!flags[key]) continue;
    for (const dependency of capabilityDependencies[key])
      if (!flags[dependency]) throw new Error(key + ' requires ' + dependency);
  }
  return Object.freeze({
    ...flags,
    legacy:
      preset === 'legacy' &&
      Object.keys(overrides).every((key) =>
        [
          'siteOps',
          'trafficAnalytics',
          'googleTrafficSync',
          'adminMcp',
        ].includes(key)
      ),
  });
}
