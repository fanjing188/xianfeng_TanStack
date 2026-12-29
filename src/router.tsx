import { createRouter } from '@tanstack/react-router';

import { loadAdminMessages } from '@/core/i18n/admin-messages';
import {
  installAdminBrowserLocale,
  routerAdminPanelPath,
} from '@/core/i18n/admin-panel';
import { publicNavigationLocale } from '@/core/i18n/public-locale';
import {
  hasPathPrefix,
  INTERNAL_ADMIN_PATH,
  isRetiredAdminPath,
  replacePathPrefix,
} from '@/lib/admin-panel-path';
import { deLocalizeUrl, localizeUrl } from '@/paraglide/runtime.js';

import { routeTree } from './routeTree.gen';

export async function getRouter() {
  if (typeof document !== 'undefined' && routerAdminPanelPath())
    await loadAdminMessages();
  return createAppRouter();
}

function createAppRouter() {
  installAdminBrowserLocale();
  const panelPath = routerAdminPanelPath();
  const router = createRouter({
    routeTree,
    defaultPreload: 'intent',
    scrollRestoration: true,
    // Paraglide owns locale prefixes: incoming URLs are de-localized before
    // matching (routes are locale-free), outgoing hrefs get re-localized.
    rewrite: {
      input: ({ url }) => {
        if (panelPath && hasPathPrefix(url.pathname, panelPath)) {
          return replacePathPrefix(url, panelPath, INTERNAL_ADMIN_PATH);
        }
        if (
          isRetiredAdminPath(url.pathname, panelPath ?? INTERNAL_ADMIN_PATH)
        ) {
          return url;
        }
        return deLocalizeUrl(url);
      },
      output: ({ url }) => {
        if (panelPath && hasPathPrefix(url.pathname, INTERNAL_ADMIN_PATH)) {
          return replacePathPrefix(url, INTERNAL_ADMIN_PATH, panelPath);
        }
        return localizeUrl(url, { locale: publicNavigationLocale() });
      },
    },
  });
  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
