import { createIsomorphicFn } from '@tanstack/react-start';
import { getRequest } from '@tanstack/react-start/server';

import { getAdminPanelPath } from '@/config/admin-panel';
import { hasPathPrefix } from '@/lib/admin-panel-path';
import { getLocale, overwriteGetLocale } from '@/paraglide/runtime.js';

const readDocumentPrefix = () =>
  document.documentElement.getAttribute('data-admin-panel');

// The SSR router can match the configured URL. The browser gets that mapping
// only on an authorized dashboard document. Public links enter by document load.
export const routerAdminPanelPath = createIsomorphicFn()
  .server(getAdminPanelPath)
  .client(readDocumentPrefix);

export const documentAdminPanelPath = createIsomorphicFn()
  .server(() => {
    const prefix = getAdminPanelPath();
    return hasPathPrefix(new URL(getRequest().url).pathname, prefix)
      ? prefix
      : null;
  })
  .client(readDocumentPrefix);

let browserLocaleInstalled = false;

export function installAdminBrowserLocale() {
  if (typeof document === 'undefined' || browserLocaleInstalled) return;
  browserLocaleInstalled = true;
  const resolvePublicLocale = getLocale;
  overwriteGetLocale(() => {
    const prefix = readDocumentPrefix();
    return prefix && hasPathPrefix(window.location.pathname, prefix)
      ? 'zh'
      : resolvePublicLocale();
  });
}
