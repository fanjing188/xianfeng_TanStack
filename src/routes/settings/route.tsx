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
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link, usePathname } from '@/core/i18n/navigation';
import { envConfigs } from '@/config';
import { guestCenterAvailable } from '@/lib/guest-policy';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { useGuestPostInfo } from '@/hooks/use-guest-posts';
import { useUserFeatures } from '@/hooks/use-user-features';
import { useVisitor } from '@/hooks/use-visitor';
import { Footer } from '@/blocks/footer';
import { Header } from '@/blocks/header';
import { SupportWidget } from '@/blocks/support-widget';
import { AppLayout } from '@/components/app-layout';
import type { NavItem } from '@/components/app-sidebar';
import { buttonVariants } from '@/components/ui/button';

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
  // The previous layout can render while the router loads the destination.
  // Keep the account sign-in redirect scoped to settings during that render.
  if (path !== '/settings' && !path.startsWith('/settings/')) return null;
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
      const navigation = [
        {
          href: '/settings/guest',
          label: m['guest.title'](),
          icon: ShieldCheck,
          show: true,
        },
        {
          href: '/settings/tasks',
          label: m['jobs.history'](),
          icon: History,
          show: g.active && capabilities.ai,
        },
        {
          href: '/settings/credits',
          label: m['settings.nav.credits'](),
          icon: Coins,
          show: g.active && features.credits,
        },
        {
          href: '/settings/payments',
          label: m['settings.nav.payments'](),
          icon: Receipt,
          show: g.active && features.payments,
        },
        {
          href: '/settings/billing',
          label: m['settings.nav.billing'](),
          icon: CreditCard,
          show: g.active && features.billing,
        },
        {
          href: '/settings/guest-posts',
          label: m['settings.nav.guest_posts'](),
          icon: PenLine,
          show: g.active && postsEnabled && g.purchase,
        },
      ];
      return (
        <div className="bg-background text-foreground flex min-h-screen flex-col">
          <Header />
          <main className="bg-muted/25 min-w-0 flex-1">
            <div className="border-border bg-background border-y">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-5 gap-y-2 px-4 py-3 sm:px-6">
                <nav
                  aria-label={m['guest.title']()}
                  className="flex min-w-0 flex-wrap gap-1"
                >
                  {navigation
                    .filter((item) => item.show)
                    .map(({ href, label, icon: Icon }) => (
                      <Link
                        key={href}
                        href={href}
                        aria-current={
                          path === href || path.startsWith(href + '/')
                            ? 'page'
                            : undefined
                        }
                        className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
                      >
                        <Icon aria-hidden="true" className="size-4 shrink-0" />
                        {label}
                      </Link>
                    ))}
                </nav>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link
                    href="/"
                    className={buttonVariants({ variant: 'outline' })}
                  >
                    <Home aria-hidden="true" />
                    {m['common.systems.home']()}
                  </Link>
                  {g.purchase && (
                    <Link href="/pricing" className={buttonVariants()}>
                      <Coins aria-hidden="true" />
                      {m['guest.card.getCredits']()}
                    </Link>
                  )}
                  {g.login && (
                    <Link
                      href="/sign-in"
                      className={cn(
                        buttonVariants({ variant: 'ghost' }),
                        'text-muted-foreground'
                      )}
                    >
                      {m['guest.signIn']()}
                    </Link>
                  )}
                </div>
              </div>
            </div>
            <div className="mx-auto max-w-6xl min-w-0 px-4 py-6 sm:px-6 sm:py-8">
              {posts && !g.verified && g.purchase ? (
                <Link href="/settings/guest">{m['guest.bind']()}</Link>
              ) : (
                <Outlet />
              )}
            </div>
          </main>
          <Footer />
        </div>
      );
    }
  }
  return (
    <AccountLayout
      showGuestCenter={!!session.data?.user && guestCenterAvailable(g)}
    />
  );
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
      href: '/settings/rewards',
      label: m['rewards.title'](),
      icon: Coins,
      group: accountGroup,
      show: features.credits,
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
