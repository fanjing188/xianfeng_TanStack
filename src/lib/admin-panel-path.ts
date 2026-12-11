export const INTERNAL_ADMIN_PATH = '/admin';

export function hasPathPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function replacePathPrefix(url: URL, from: string, to: string): URL {
  const result = new URL(url);
  result.pathname = to + url.pathname.slice(from.length);
  return result;
}

export function isRetiredAdminPath(pathname: string, panelPath: string) {
  return (
    hasPathPrefix(pathname, '/zh/admin') ||
    hasPathPrefix(pathname, `/zh${panelPath}`) ||
    (panelPath !== INTERNAL_ADMIN_PATH &&
      hasPathPrefix(pathname, INTERNAL_ADMIN_PATH))
  );
}
