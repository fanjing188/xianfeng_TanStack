import { sitePathAccess } from '@/product/access';
import { capabilities } from '@/product/capabilities';

import { getAuth } from '@/core/auth';
import { getAdminPanelPath } from '@/config/admin-panel';
import { hasPermission } from '@/modules/rbac/service';
import { hasPathPrefix } from '@/lib/admin-panel-path';
import { getCookieFromHeader } from '@/lib/cookie';
import { ADMIN_RETURN_PARAM } from '@/lib/redirect';
import {
  baseLocale,
  cookieName,
  isLocale,
  localizeHref,
} from '@/paraglide/runtime.js';

export const adminPageHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

export async function getAdminPageAccess(request: Request, pathname: string) {
  const panel = getAdminPanelPath();
  if (
    !hasPathPrefix(pathname, panel) ||
    sitePathAccess(pathname, capabilities, panel) !== 'allowed'
  )
    return 'denied' as const;
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session?.user) return 'sign-in' as const;
  if (
    hasPathPrefix(pathname, panel + '/rewards') &&
    !(await hasPermission(session.user.id, 'admin.rewards.read'))
  )
    return 'denied' as const;
  return (await hasPermission(session.user.id, 'admin.*'))
    ? ('allowed' as const)
    : ('denied' as const);
}

export function getAdminSignInHref(request: Request, destination: URL) {
  const search = new URLSearchParams({
    callbackUrl: destination.pathname + destination.search + destination.hash,
    [ADMIN_RETURN_PARAM]: '1',
  });
  const locale = getCookieFromHeader(request.headers.get('cookie'), cookieName);
  return localizeHref(`/sign-in?${search}`, {
    locale: isLocale(locale) ? locale : baseLocale,
  });
}
