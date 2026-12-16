import { createFileRoute, Outlet } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import {
  Coins,
  CreditCard,
  History,
  Home,
  Key,
  LayoutDashboard,
  LifeBuoy,
  PenLine,
  Receipt,
  User,
  Users,
} from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link, usePathname } from '@/core/i18n/navigation';
import { envConfigs } from '@/config';
import { guestCenterAvailable } from '@/lib/guest-policy';
import { m } from '@/paraglide/messages.js';
import { useGuestPostInfo } from '@/hooks/use-guest-posts';
import { useUserFeatures } from '@/hooks/use-user-features';
import { useVisitor } from '@/hooks/use-visitor';
import { SupportWidget } from '@/blocks/support-widget';
import { AppLayout } from '@/components/app-layout';
import type { NavItem } from '@/components/app-sidebar';

export const Route = createFileRoute('/settings')({
  component: SettingsLayout,
});

function SettingsLayout() {
  const path = usePathname(),
    session = useSession();
  const features = useUserFeatures();
  const postsEnabled = useGuestPostInfo().data?.enabled;
  const guest = useVisitor(!session.isPending);
  const g = guest.data;
  if (
    !session.data?.user &&
    /^\/settings\/(guest|guest-posts|payments|billing|credits|tasks)(\/|$)/.test(
      path
    )
  ) {
    if (session.isPending || guest.isPending) return null;
    if (
      g &&
      (path === '/settings/guest' ||
        g.active ||
        (path.includes('/guest-posts') && g.purchase))
    ) {
      const posts = path.includes('/guest-posts');
      return (
        <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
          <nav className="flex flex-wrap gap-4 border-b pb-4 text-sm">
            <Link href="/">{envConfigs.app_name}</Link>
            <Link href="/settings/guest">{m['guest.title']()}</Link>
            {g.active && capabilities.ai && (
              <Link href="/settings/tasks">{m['jobs.history']()}</Link>
            )}
            {g.active && (
              <>
                {navItemsForGuest()
                  .filter(
                    (_, i) =>
                      [
                        features.credits,
                        features.payments,
                        features.billing,
                        postsEnabled && g.purchase,
                      ][i]
                  )
                  .map((x) => (
                    <Link key={x.href} href={x.href}>
                      {x.label}
                    </Link>
                  ))}
              </>
            )}
            {g.purchase && <Link href="/pricing">{m['guest.buy']()}</Link>}
            {g.login && <Link href="/sign-in">{m['guest.signIn']()}</Link>}
          </nav>
          {posts && !g.verified && g.purchase ? (
            <Link href="/settings/guest">{m['guest.bind']()}</Link>
          ) : (
            <Outlet />
          )}
        </main>
      );
    }
  }
  return (
    <AccountLayout
      showGuestCenter={!!session.data?.user && guestCenterAvailable(g)}
    />
  );
}
function navItemsForGuest() {
  return ['credits', 'payments', 'billing', 'guest-posts'].map((v, i) => ({
    href: '/settings/' + v,
    label: [
      m['settings.nav.credits'](),
      m['settings.nav.payments'](),
      m['settings.nav.billing'](),
      m['settings.nav.guest_posts'](),
    ][i],
  }));
}
function AccountLayout({ showGuestCenter }: { showGuestCenter: boolean }) {
  const accountGroup = m['settings.nav.group_account']();
  const contentGroup = m['settings.nav.group_content']();
  // Optional pages an admin switches in Settings → Users → User Features.
  const features = useUserFeatures();
  const navItems: (NavItem & { show?: boolean })[] = [
    {
      href: '/settings',
      label: m['settings.nav.overview'](),
      icon: LayoutDashboard,
    },
    {
      href: '/settings/tasks',
      label: m['jobs.history'](),
      icon: History,
      group: accountGroup,
      show: capabilities.ai,
    },
    {
      href: '/settings/profile',
      label: m['settings.nav.profile'](),
      icon: User,
      group: accountGroup,
    },
    {
      href: '/settings/guest',
      label: m['guest.title'](),
      icon: Users,
      group: accountGroup,
      show: showGuestCenter,
    },
    {
      href: '/settings/credits',
      label: m['settings.nav.credits'](),
      icon: Coins,
      group: accountGroup,
      show: features.credits,
    },
    {
      href: '/settings/billing',
      label: m['settings.nav.billing'](),
      icon: CreditCard,
      group: accountGroup,
      show: features.billing,
    },
    {
      href: '/settings/payments',
      label: m['settings.nav.payments'](),
      icon: Receipt,
      group: accountGroup,
      show: features.payments,
    },
    {
      href: '/settings/apikeys',
      label: m['settings.nav.apikeys'](),
      icon: Key,
      group: accountGroup,
      show: features.apikeys,
    },
    {
      href: '/settings/tickets',
      label: m['settings.nav.tickets'](),
      icon: LifeBuoy,
      group: contentGroup,
      show: features.tickets,
    },
  ].filter((item) => item.show !== false);

  // Only when the site accepts guest posts.
  const guestPostInfo = useGuestPostInfo();
  if (guestPostInfo.data?.enabled) {
    navItems.push({
      href: '/settings/guest-posts',
      label: m['settings.nav.guest_posts'](),
      icon: PenLine,
      group: contentGroup,
    });
  }

  const footerNavItems = [
    { href: '/', label: m['common.systems.home'](), icon: Home, newTab: true },
  ];

  return (
    <AppLayout
      navItems={navItems}
      footerNavItems={footerNavItems}
      brand={envConfigs.app_name}
      logo={envConfigs.app_logo}
      brandHref="/settings"
    >
      <Outlet />
      <SupportWidget />
    </AppLayout>
  );
}
