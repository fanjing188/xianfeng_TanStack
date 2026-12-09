import { createRouter } from '@tanstack/react-router';

import { publicNavigationLocale } from '@/core/i18n/public-locale';
import { deLocalizeUrl, localizeUrl } from '@/paraglide/runtime.js';

import { routeTree } from './routeTree.gen';

const retiredAdminPrefix = /^\/zh\/admin(?:\/|$)/;

export function getRouter() {
  const router = createRouter({
    routeTree,
    defaultPreload: 'intent',
    scrollRestoration: true,
    // Paraglide owns locale prefixes: incoming URLs are de-localized before
    // matching (routes are locale-free), outgoing hrefs get re-localized.
    rewrite: {
      input: ({ url }) =>
        retiredAdminPrefix.test(url.pathname) ? url : deLocalizeUrl(url),
      output: ({ url }) =>
        retiredAdminPrefix.test(url.pathname)
          ? url
          : localizeUrl(url, { locale: publicNavigationLocale() }),
    },
  });
  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
