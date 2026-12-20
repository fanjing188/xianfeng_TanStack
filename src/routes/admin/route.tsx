import {
  createFileRoute,
  notFound,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { sitePathAccess } from '@/product/access';
import { capabilities } from '@/product/capabilities';
import {
  Activity,
  Bot,
  CreditCard,
  FolderOpen,
  Gift,
  Home,
  LayoutDashboard,
  ListChecks,
  ScrollText,
  Settings,
  Shield,
} from 'lucide-react';

import { envConfigs } from '@/config';
import { m } from '@/paraglide/messages.js';
import { AppLayout } from '@/components/app-layout';

const checkAdminPage = createServerFn()
  .inputValidator((href: string) => href)
  .handler(async ({ data }) => {
    const { getRequest, setResponseHeaders } =
      await import('@tanstack/react-start/server');
    const { adminPageHeaders, resolveAdminPage, getAdminSignInHref } =
      await import('@/server/admin/page-access');
    setResponseHeaders(new Headers(adminPageHeaders));

    const request = getRequest();
    const url = new URL(data, request.url);
    if (url.origin !== new URL(request.url).origin) {
      return { access: 'denied' as const };
    }
    const { access, activity, logs } = await resolveAdminPage(
      request,
      url.pathname
    );
    return {
      access,
      activity,
      logs,
      signInHref:
        access === 'sign-in' ? getAdminSignInHref(request, url) : null,
    };
  });

export const Route = createFileRoute('/admin')({
  beforeLoad: async ({ location }) => {
    const { access, signInHref, activity, logs } = await checkAdminPage({
      data: location.publicHref,
    });
    if (access === 'allowed')
      return { activity: activity ?? [], logs: logs ?? false };
    if (signInHref) throw redirect({ href: signInHref, reloadDocument: true });
    throw notFound();
  },
  component: AdminLayout,
});

function AdminLayout() {
  const { activity, logs } = Route.useRouteContext();
  const group = m['common.systems.admin']();
  const navItems = [
    {
      href: '/admin',
      label: m['admin.nav.overview'](),
      icon: LayoutDashboard,
      group,
    },
    {
      href: '/admin/traffic',
      label: m['admin.traffic.nav'](),
      icon: Activity,
      group,
    },
    {
      href: '/admin/users',
      label: m['admin.nav.rbac'](),
      icon: Shield,
      group,
      items: [
        { href: '/admin/users', label: m['admin.nav.users']() },
        { href: '/admin/invite-codes', label: m['admin.nav.invite_codes']() },
        { href: '/admin/roles', label: m['admin.nav.roles']() },
        { href: '/admin/permissions', label: m['admin.nav.permissions']() },
      ],
    },
    {
      href: '/admin/ai-tasks',
      label: m['admin.tasks.title'](),
      icon: ListChecks,
      group,
    },
    {
      href: '/admin/logs',
      label: m['admin.logs.title'](),
      icon: ScrollText,
      group,
    },
    {
      href: '/admin/payments',
      label: m['admin.nav.billing'](),
      icon: CreditCard,
      group,
      items: [
        { href: '/admin/payments', label: m['admin.nav.payments']() },
        { href: '/admin/subscriptions', label: m['admin.nav.subscriptions']() },
        { href: '/admin/credits', label: m['admin.nav.credits']() },
      ],
    },
    {
      href: '/admin/categories',
      label: m['admin.nav.content'](),
      icon: FolderOpen,
      group,
      items: [
        { href: '/admin/categories', label: m['admin.nav.categories']() },
        { href: '/admin/posts', label: m['admin.nav.posts']() },
        { href: '/admin/guest-posts', label: m['admin.nav.guest_posts']() },
        { href: '/admin/tickets', label: m['admin.nav.tickets']() },
      ],
    },
  ];

  const allowed = (href: string) =>
    sitePathAccess(href, capabilities) === 'allowed' &&
    (href !== '/admin/logs' || logs);
  const visibleItems = navItems.flatMap<(typeof navItems)[number]>((item) => {
    if (!item.items) return allowed(item.href) ? [item] : [];
    const items = item.items.filter((child) => allowed(child.href));
    return items.length ? [{ ...item, href: items[0].href, items }] : [];
  });
  const footerNavItems = [
    {
      href: '/admin/agent',
      label: m['admin.nav.agent'](),
      icon: Bot,
    },
    {
      href: '/admin/activities',
      label: m['ops.title'](),
      icon: Gift,
    },

    {
      href: '/admin/settings',
      label: m['admin.nav.settings'](),
      icon: Settings,
    },
    { href: '/', label: m['common.systems.home'](), icon: Home, newTab: true },
  ].filter(
    ({ href }) =>
      href === '/' ||
      (allowed(href) &&
        (href !== '/admin/activities' ||
          activity.some((code) => code.endsWith('.read'))))
  );

  return (
    <AppLayout
      navItems={visibleItems}
      footerNavItems={footerNavItems}
      brand={envConfigs.app_name}
      logo={envConfigs.app_logo}
      brandHref="/admin"
      profileHref="/settings/profile"
      showLanguageSelector={false}
      loadingLabel={m['admin.loading']()}
      userFallback={m['admin.account_fallback']()}
      sidebarLabels={{
        title: m['admin.sidebar.title'](),
        description: m['admin.sidebar.description'](),
        toggle: m['admin.sidebar.toggle'](),
      }}
      requirePermission="admin.*"
    >
      <Outlet />
    </AppLayout>
  );
}
