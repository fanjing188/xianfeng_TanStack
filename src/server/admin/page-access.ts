import { sitePathAccess } from '@/product/access';
import { capabilities } from '@/product/capabilities';

import { getAuth } from '@/core/auth';
import { matchPermission } from '@/core/auth/rbac';
import { getAdminPanelPath } from '@/config/admin-panel';
import { getUserPermissionCodes } from '@/modules/rbac/service';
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

export async function resolveAdminPage(request: Request, pathname: string) {
  const panel = getAdminPanelPath();
  const denied = {
    access: 'denied' as const,
    activity: [] as string[],
    logs: false,
  };
  if (
    !hasPathPrefix(pathname, panel) ||
    ['/guest', '/rewards'].some((k) => hasPathPrefix(pathname, panel + k)) ||
    sitePathAccess(pathname, capabilities, panel) !== 'allowed'
  )
    return denied;
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session?.user) return { ...denied, access: 'sign-in' as const };
  const codes = await getUserPermissionCodes(session.user.id);
  if (!matchPermission('admin.*', codes)) return denied;
  if (
    hasPathPrefix(pathname, panel + '/traffic') &&
    !matchPermission('admin.analytics.traffic.read', codes)
  )
    return denied;
  const logs = matchPermission('admin.logs.read', codes);
  if (hasPathPrefix(pathname, panel + '/logs') && !logs) return denied;
  const activity = activityAccess(codes);
  if (
    hasPathPrefix(pathname, panel + '/activities') &&
    !activity.some((k) => k.endsWith('.read'))
  )
    return denied;
  return { access: 'allowed' as const, activity, logs };
}
export async function getAdminPageAccess(request: Request, pathname: string) {
  return (await resolveAdminPage(request, pathname)).access;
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

function activityAccess(codes: string[]) {
  return [
    'guest.read',
    'guest.configure',
    'risk.restrict',
    'promotions.write',
    ...(capabilities.credits
      ? [
          'settings.read',
          'settings.write',
          'rewards.read',
          'rewards.create',
          'rewards.update',
          'rewards.publish',
          'rewards.pause',
          'rewards.end',
        ]
      : []),
  ].filter((key) => matchPermission('admin.' + key, codes));
}
