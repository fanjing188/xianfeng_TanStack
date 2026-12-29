import { hasPathPrefix, INTERNAL_ADMIN_PATH } from '@/lib/admin-panel-path';

import { productPathAllowed } from '../product/access';
import type { capabilities } from './capabilities';

const authPages = [
  '/auth-callback',
  '/forgot-password',
  '/reset-password',
  '/sign-in',
  '/sign-up',
  '/verify-email',
];

type SiteCapabilities = typeof capabilities;
type Access = 'allowed' | 'page' | 'api';

// Classify before the router applies locale rewriting, case-insensitive
// matching and URL decoding. Never pass this normalized path to a handler.
export function normalizePath(pathname: string): string | null {
  try {
    while (/%[0-9a-f]{2}/i.test(pathname)) {
      pathname = decodeURIComponent(pathname);
    }
  } catch {
    return null;
  }

  if (/[\x00-\x1f\x7f]/.test(pathname)) return null;

  const segments: string[] = [];
  for (const segment of pathname.toLowerCase().split(/[\\/]+/)) {
    if (segment === '..') {
      segments.pop();
    } else if (segment && segment !== '.') {
      segments.push(segment);
    }
  }
  while (segments[0] === 'zh') segments.shift();
  return '/' + segments.join('/');
}

export function sitePathAccess(
  pathname: string,
  enabled: SiteCapabilities,
  adminPath = INTERNAL_ADMIN_PATH
): Access {
  const rawPath = pathname.toLowerCase().replace(/^\/zh(?=\/|$)/, '') || '/';
  const rawAccess = classifyPath(rawPath, enabled, adminPath);
  if (rawAccess !== 'allowed') return rawAccess;
  const path = normalizePath(pathname);
  if (!path) return hasPathPrefix(rawPath, '/api') ? 'api' : 'page';

  // The configured admin page needs its outer session and permission check.
  // Reject aliases that would match the router but miss that check.
  if (
    (hasPathPrefix(path, adminPath) ||
      hasPathPrefix(path, INTERNAL_ADMIN_PATH)) &&
    !hasPathPrefix(pathname, adminPath)
  ) {
    return 'page';
  }
  return classifyPath(path, enabled, adminPath);
}

function classifyPath(
  path: string,
  enabled: SiteCapabilities,
  adminPath: string
): Access {
  if (!productPathAllowed(path, enabled))
    return hasPathPrefix(path, '/api') || hasPathPrefix(path, '/_serverfn')
      ? 'api'
      : 'page';
  const under = (...prefixes: string[]) =>
    prefixes.some((prefix) => hasPathPrefix(path, prefix));
  const auth = enabled.database && enabled.auth;
  const admin = auth && enabled.admin;
  const billing = auth && enabled.billing;
  const credits = auth && enabled.credits;
  const tickets = auth && enabled.tickets;
  const blog = enabled.blog;
  const guestPosts = blog && billing;

  if (under('/_serverfn')) {
    // Existing DB-backed features use TanStack server functions. A
    // standalone site does not expose the template's RPC namespace.
    return enabled.database ? 'allowed' : 'api';
  }

  if (under('/api')) {
    if (under('/api/traffic-google'))
      return enabled.googleTrafficSync ? 'allowed' : 'api';
    if (under('/api/analytics/collect'))
      return enabled.trafficAnalytics ? 'allowed' : 'api';
    if (under('/api/tools/ai') && (!enabled.ai || !credits)) return 'api';
    if (under('/api/tools')) return enabled.serverApi ? 'allowed' : 'api';
    if (!enabled.serverApi) return 'api';
    if (under('/api/config/public')) {
      return enabled.legacy || auth ? 'allowed' : 'api';
    }
    if (under('/api/admin')) {
      if (!admin) return 'api';
      const rules: [boolean, string[]][] = [
        [enabled.adminMcp, ['/api/admin/agent/mcp']],
        [enabled.siteOps, ['/api/admin/ops']],
        [enabled.trafficAnalytics, ['/api/admin/analytics/traffic']],
        [enabled.googleTrafficSync, ['/api/admin/analytics/traffic/google']],
        [false, ['/api/admin/ai-tasks']],
        [enabled.tasks, ['/api/admin/tasks']],
        [billing, ['/api/admin/orders', '/api/admin/subscriptions']],
        [billing && credits, ['/api/admin/pack-promos']],
        [
          credits,
          [
            '/api/admin/credits',
            '/api/admin/rewards',
            '/api/admin/users/credits',
          ],
        ],
        [tickets, ['/api/admin/tickets']],
        [
          blog || enabled.adminPosts,
          ['/api/admin/categories', '/api/admin/posts'],
        ],
        [guestPosts, ['/api/admin/guest-posts']],
      ];
      return rules.some(([on, paths]) => !on && under(...paths))
        ? 'api'
        : 'allowed';
    }

    const rules: [boolean, string[]][] = [
      [
        billing,
        ['/api/payment', '/api/user/orders', '/api/user/subscriptions'],
      ],
      [credits, ['/api/credits', '/api/rewards', '/api/user/credits']],
      [tickets, ['/api/tickets']],
      [auth, ['/api/storage/guest-input']],
      [enabled.storage, ['/api/storage/public-image']],
      [enabled.storage && auth, ['/api/storage']],
      [guestPosts, ['/api/guest-posts']],
      [auth, ['/api/guest', '/api/invite-codes']],
      [auth, ['/api/auth', '/api/apikeys', '/api/user', '/api/events']],
      [enabled.ai && auth, ['/api/ai']],
      [enabled.tasks && auth, ['/api/tasks']],
    ];
    const rule = rules.find(([, paths]) => under(...paths));
    return (rule ? rule[0] : enabled.legacy) ? 'allowed' : 'api';
  }

  if (under(INTERNAL_ADMIN_PATH, adminPath)) {
    if (!admin) return 'page';
    const section = path.slice(
      (hasPathPrefix(path, adminPath) ? adminPath : INTERNAL_ADMIN_PATH).length
    );
    const sections: [boolean, string[]][] = [
      [enabled.siteOps, ['/ops']],
      [enabled.trafficAnalytics, ['/traffic']],
      [false, ['/ai-tasks']],
      [enabled.tasks, ['/tasks']],
      [tickets, ['/tickets']],
      [credits, ['/credits', '/rewards']],
      [billing, ['/payments', '/subscriptions']],
      [blog || enabled.adminPosts, ['/posts', '/categories']],
      [guestPosts, ['/guest-posts']],
    ];
    return sections.some(
      ([on, paths]) =>
        !on && paths.some((prefix) => hasPathPrefix(section, prefix))
    )
      ? 'page'
      : 'allowed';
  }

  const rules: [boolean, string[]][] = [
    [enabled.ai && credits, ['/tools/ai']],
    [enabled.ai && auth, ['/settings/tasks']],
    [auth, ['/settings', ...authPages]],
    [billing, ['/pricing', '/settings/billing', '/settings/payments']],
    [credits, ['/settings/credits', '/settings/rewards']],
    [tickets, ['/settings/tickets']],
    [blog, ['/blog']],
    [guestPosts, ['/guest-post', '/settings/guest-posts']],
    [auth, ['/redeem-invite']],
  ];
  return rules.some(([on, paths]) => !on && under(...paths))
    ? 'page'
    : 'allowed';
}
