import type { capabilities } from '../lib/capabilities';

export { normalizePath, sitePathAccess } from '../lib/site-access';

// Only narrow access. Returning true still applies every engine gate.
export function productPathAllowed(
  _path: string,
  _enabled: typeof capabilities
): boolean {
  return true;
}
