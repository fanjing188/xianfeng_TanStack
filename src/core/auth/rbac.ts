export const ROLES = {
  SUPER_ADMIN: 'super_admin',
  ADMIN: 'admin',
  EDITOR: 'editor',
  VIEWER: 'viewer',
} as const;

export enum RoleStatus {
  ACTIVE = 'active',
  DISABLED = 'disabled',
  DELETED = 'deleted',
}

export const TRAFFIC_GOOGLE_MANAGE_PERMISSION =
  'admin.analytics.traffic.google.manage';
export const TRAFFIC_GOOGLE_CONFIGURE_PERMISSION =
  'admin.analytics.traffic.google.configure';
export const TRAFFIC_GOOGLE_SYNC_PERMISSION =
  'admin.analytics.traffic.google.sync';

const exactAdminPermissions = new Set([
  'admin.passwords.reset',
  'admin.payments.refund',
  'admin.guest-posts.reject',
  'admin.tasks.content',
  'admin.logs.audit.read',
  'admin.promotions.pack.write',
  'admin.activities.read',
  'admin.activities.write',
  'admin.promotions.publish',
  'admin.promotions.pack.publish',
  TRAFFIC_GOOGLE_MANAGE_PERMISSION,
  TRAFFIC_GOOGLE_CONFIGURE_PERMISSION,
  TRAFFIC_GOOGLE_SYNC_PERMISSION,
]);

export function requiresExplicitAdminPermission(code: string): boolean {
  return (
    code.startsWith('admin.ops.') ||
    exactAdminPermissions.has(code) ||
    code.startsWith('admin.activity-risk.') ||
    (code.startsWith('admin.rewards.') && code !== 'admin.rewards.read')
  );
}

export function matchPermission(
  permissionCode: string,
  permissionCodes: string[]
): boolean {
  if (permissionCodes.includes(permissionCode)) return true;
  if (permissionCode.startsWith('admin.ops.')) return false;
  if (permissionCode === TRAFFIC_GOOGLE_SYNC_PERMISSION) return false;
  if (requiresExplicitAdminPermission(permissionCode))
    return permissionCodes.includes('*');
  const parts = permissionCode.split('.');
  for (let i = parts.length - 1; i > 0; i--) {
    const wildcard = parts.slice(0, i).join('.') + '.*';
    if (permissionCodes.includes(wildcard)) return true;
  }
  if (permissionCodes.includes('*')) return true;
  return false;
}

export function canAccessAdminPanel(codes: string[]): boolean {
  return codes.includes('admin.access') || matchPermission('admin.*', codes);
}

export function matchAnyPermission(
  permissionCodes: string[],
  userPermissionCodes: string[]
): boolean {
  for (const code of permissionCodes) {
    if (matchPermission(code, userPermissionCodes)) return true;
  }
  return false;
}

export function matchAllPermissions(
  permissionCodes: string[],
  userPermissionCodes: string[]
): boolean {
  for (const code of permissionCodes) {
    if (!matchPermission(code, userPermissionCodes)) return false;
  }
  return true;
}
