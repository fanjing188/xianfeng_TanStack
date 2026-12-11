import { INTERNAL_ADMIN_PATH } from '@/lib/admin-panel-path';

// Top-level public routes and framework/static namespaces. The dot-free
// format also rules out file routes and assets such as robots.txt and logo.svg.
const reservedPaths = new Set([
  '/api',
  '/assets',
  '/imgs',
  '/zh',
  '/settings',
  '/pricing',
  '/blog',
  '/guest-post',
  '/privacy-policy',
  '/terms-of-service',
  '/sign-in',
  '/sign-up',
  '/verify-email',
  '/forgot-password',
  '/reset-password',
  '/auth-callback',
  '/redeem-invite',
]);

export function parseAdminPanelPath(value: string | undefined): string {
  if (value === undefined) return INTERNAL_ADMIN_PATH;
  if (!/^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || reservedPaths.has(value)) {
    throw new Error(
      'ADMIN_PANEL_PATH must be an unused top-level path with lowercase letters, digits, and single hyphens'
    );
  }
  return value;
}

export function getAdminPanelPath(): string {
  const workersEnv = (
    globalThis as typeof globalThis & {
      __CF_ENV__?: { ADMIN_PANEL_PATH?: string };
    }
  ).__CF_ENV__;
  return parseAdminPanelPath(
    workersEnv?.ADMIN_PANEL_PATH ?? process.env.ADMIN_PANEL_PATH
  );
}
