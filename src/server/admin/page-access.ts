import { capabilities } from '@/product/capabilities';

import { getAuth } from '@/core/auth';
import {
  canAccessAdminPanel,
  matchAnyPermission,
  matchPermission,
} from '@/core/auth/rbac';
import { getAdminPanelPath } from '@/config/admin-panel';
import { getUserPermissionCodes } from '@/modules/rbac/service';
import { hasPathPrefix } from '@/lib/admin-panel-path';
import { getCookieFromHeader } from '@/lib/cookie';
import { ADMIN_RETURN_PARAM } from '@/lib/redirect';
import { normalizePath, sitePathAccess } from '@/lib/site-access';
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

const adminSections = [
  ['', ['payments.read']],
  ['/ops', ['ops.read', 'ops.onboarding.read']],
  ['/activities', []],
  ['/traffic', ['analytics.traffic.read']],
  ['/tasks', ['tasks.read']],
  ['/users', ['users.read']],
  ['/invite-codes', ['invite_codes.read']],
  ['/roles', ['roles.read']],
  ['/permissions', ['permissions.read']],
  ['/payments', ['payments.read']],
  ['/subscriptions', ['subscriptions.read']],
  ['/credits', ['credits.read']],
  ['/posts', ['posts.read']],
  ['/categories', ['categories.read']],
  ['/guest-posts', ['guest-posts.read']],
  ['/tickets', ['tickets.read']],
  ['/logs', ['logs.read']],
  ['/agent', ['*']],
  ['/settings', ['settings.read']],
] as const;
type AdminSection = (typeof adminSections)[number][0];

function allowedAdminSections(
  codes: string[],
  panel: string,
  activity: string[]
): AdminSection[] {
  if (!canAccessAdminPanel(codes)) return [];
  return adminSections
    .filter(
      ([path, permissions]) =>
        sitePathAccess(panel + path, capabilities, panel) === 'allowed' &&
        (path === '/activities'
          ? activity.some(
              (key) => key.endsWith('.read') && key !== 'activities.read'
            )
          : matchAnyPermission(
              permissions.map((code) => 'admin.' + code),
              codes
            ))
    )
    .map(([path]) => path);
}

export async function resolveAdminPage(request: Request, pathname: string) {
  const panel = getAdminPanelPath();
  const denied = {
    access: 'denied' as const,
    activity: [] as string[],
    sections: [] as AdminSection[],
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
  const activity = activityAccess(codes);
  const sections = allowedAdminSections(codes, panel, activity);
  const path = normalizePath(pathname);
  if (!path || !hasPathPrefix(path, panel)) return denied;
  const section = path.slice(panel.length);
  // User details share the users permission. Other sections use exact paths.
  const sectionKey = /^\/users\/[^/]+$/.test(section) ? '/users' : section;
  if (
    !sections.length ||
    (section && !sections.some((item) => item === sectionKey))
  )
    return denied;
  return {
    access: 'allowed' as const,
    activity,
    sections,
    opsAccess: capabilities.siteOps
      ? codes.filter((code) => code.startsWith('admin.ops.'))
      : [],
    canEditSettings: matchPermission('admin.settings.write', codes),
    contentActions: {
      writePosts:
        sections.includes('/posts') &&
        matchPermission('admin.posts.write', codes),
      deletePosts:
        sections.includes('/posts') &&
        matchPermission('admin.posts.delete', codes),
      writeCategories:
        sections.includes('/categories') &&
        matchPermission('admin.categories.write', codes),
      deleteCategories:
        sections.includes('/categories') &&
        matchPermission('admin.categories.delete', codes),
    },
    taskAccess: {
      scope: [
        'users.read',
        'guest.read',
        'credits.read',
        'tasks.content',
        'tasks.logs',
        'tasks.rejections',
      ]
        .map((code) => Number(matchPermission('admin.' + code, codes)))
        .join(''),
      logs: matchPermission('admin.tasks.logs', codes),
      rejections: matchPermission('admin.tasks.rejections', codes),
    },
  };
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
    'activity-risk.read',
    ...(matchPermission('admin.activity-risk.read', codes)
      ? ['activity-risk.write']
      : []),
    ...(capabilities.billing && capabilities.credits
      ? ['promotions.read', 'promotions.pack.write', 'promotions.pack.publish']
      : []),
    'activities.read',
    'activities.write',
    'guest.configure',
    'risk.restrict',
    'promotions.write',
    'promotions.publish',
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
