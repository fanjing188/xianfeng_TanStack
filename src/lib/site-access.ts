import {
  normalizePath,
  sitePathAccess as productAccess,
} from '@/product/access';

import { hasPathPrefix, INTERNAL_ADMIN_PATH } from './admin-panel-path';

export { normalizePath };

// Keep the server-only optional feature outside the replaceable product module.
// HTTP, page navigation and agent discovery must all use this same decision.
export function sitePathAccess(
  pathname: string,
  flags: Parameters<typeof productAccess>[1],
  panel = INTERNAL_ADMIN_PATH
) {
  const access = productAccess(pathname, flags, panel);
  if (access !== 'allowed' || flags.siteOps) return access;
  const path = normalizePath(pathname);
  if (path && hasPathPrefix(path, '/api/admin/ops')) return 'api';
  if (path && hasPathPrefix(path, panel + '/ops')) return 'page';
  return access;
}
