import {
  createFileRoute,
  notFound,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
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

import { loadAdminMessages } from '@/core/i18n/admin-messages';
import { envConfigs } from '@/config';
import { m } from '@/paraglide/messages.js';
import { AppLayout } from '@/components/app-layout';

const checkAdminPage = createServerFn()
  .validator((href: string) => href)
  .handler(async ({ data }) => {
    const { getRequest, setResponseHeaders } =
      await import('@tanstack/react-start/server');
    const { adminPageHeaders, resolveAdminPage, getAdminSignInHref } =
      await import('@/server/admin/page-access');
    setResponseHeaders(new Headers(adminPageHeaders));

    const request = getRequest();
    const url = new URL(data, request.url);
    if (url.origin !== new URL(request.url).origin) {
      return { access: 'denied' as const, signInHref: null };
    }
    const result = await resolveAdminPage(request, url.pathname);
    return {
      ...result,
      signInHref:
        result.access === 'sign-in' ? getAdminSignInHref(request, url) : null,
    };
  });

export const Route = createFileRoute('/admin')({
  beforeLoad: async ({ location }) => {
    if (typeof document !== 'undefined') await loadAdminMessages();
    const result = await checkAdminPage({
      data: location.publicHref,
    });
    if (result.access === 'allowed') return result;
    const { signInHref } = result;
    if (signInHref) throw redirect({ href: signInHref, reloadDocument: true });
    throw notFound();
  },
  component: AdminLayout,
});

function AdminLayout() {
  const { sections } = Route.useRouteContext();
  const group = m['common.systems.admin']();
  const navItems = [
    {
      href: '/admin',
      label: m['admin.nav.overview'](),
      icon: LayoutDashboard,
      group,
    },
    {
      href: '/admin/ops',
      label: m['admin.ops.title'](),
      icon: ListChecks,
      group,
    },
    {
      href: '/admin/activities',
      label: m['ops.title'](),
      icon: Gift,
      group,
    },
    {
      href: '/admin/traffic',
      label: m['admin.traffic.nav'](),
      icon: Activity,
      group,
    },
    {
      href: '/admin/tasks',
      label: m['admin.tasks.title'](),
      icon: ListChecks,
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
      href: '/admin/posts',
      label:
        sections.includes('/posts') || sections.includes('/categories')
          ? m['admin.nav.posts_categories']()
          : m['admin.nav.content'](),
      icon: FolderOpen,
      group,
      items: [
        { href: '/admin/posts', label: m['admin.nav.posts']() },
        { href: '/admin/categories', label: m['admin.nav.categories']() },
        { href: '/admin/guest-posts', label: m['admin.nav.guest_posts']() },
        { href: '/admin/tickets', label: m['admin.nav.tickets']() },
      ],
    },
    {
      href: '/admin/logs',
      label: m['admin.logs.title'](),
      icon: ScrollText,
      group,
    },
  ];

  const allowed = (href: string) =>
    sections.some((section) => href === '/admin' + section);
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
      href: '/admin/settings',
      label: m['admin.nav.settings'](),
      icon: Settings,
    },
    { href: '/', label: m['common.systems.home'](), icon: Home, newTab: true },
  ].filter(({ href }) => href === '/' || allowed(href));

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
      requirePermission="admin.access"
      requireProductMembership={false}
    >
      <Outlet />
    </AppLayout>
  );
}
