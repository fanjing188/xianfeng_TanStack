import { capabilities } from '@/product/capabilities';
import { toolNavigation } from '@/product/navigation';

import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { SiteHeader } from '@/components/site-header';

export function Header() {
  const navLinks = [
    ...(capabilities.legacy
      ? [{ href: '/#features', label: m['landing.nav.features']() }]
      : toolNavigation(getLocale()).slice(0, 3)),
    ...(capabilities.database && capabilities.auth && capabilities.billing
      ? [{ href: '/pricing', label: m['landing.nav.pricing']() }]
      : []),
    ...(capabilities.blog
      ? [{ href: '/blog', label: m['landing.nav.blog']() }]
      : []),
  ];

  return <SiteHeader navLinks={navLinks} />;
}
