import { createIsomorphicFn } from '@tanstack/react-start';
import { getRequest } from '@tanstack/react-start/server';

import { getCookie, getCookieFromHeader } from '@/lib/cookie';
import {
  baseLocale,
  cookieName,
  isLocale,
  localizeHref,
} from '@/paraglide/runtime.js';

export const isAdminPath = (pathname: string) =>
  /^\/admin(?:\/|$)/.test(pathname);

const currentPath = createIsomorphicFn()
  .client(() => window.location.pathname)
  .server(() => new URL(getRequest().url).pathname);

const readLocaleCookie = createIsomorphicFn()
  .client(() => getCookie(cookieName))
  .server(() =>
    getCookieFromHeader(getRequest().headers.get('cookie'), cookieName)
  );

export function publicNavigationLocale() {
  if (!isAdminPath(currentPath())) return undefined;
  const locale = readLocaleCookie();
  return isLocale(locale) ? locale : baseLocale;
}

export function localizePublicHref(href: string) {
  return localizeHref(href, { locale: publicNavigationLocale() });
}
