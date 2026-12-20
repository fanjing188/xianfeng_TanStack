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

export function matchPermission(
  permissionCode: string,
  permissionCodes: string[]
): boolean {
  if (permissionCodes.includes(permissionCode)) return true;
  // A Google sync grant must be assigned explicitly, including for super admins.
  if (permissionCode === TRAFFIC_GOOGLE_SYNC_PERMISSION) return false;
  if (
    permissionCode === TRAFFIC_GOOGLE_MANAGE_PERMISSION ||
    permissionCode === TRAFFIC_GOOGLE_CONFIGURE_PERMISSION
  )
    return permissionCodes.includes('*');
  if (
    permissionCode === 'admin.logs.audit.read' ||
    permissionCode === 'admin.tasks.content' ||
    (permissionCode.startsWith('admin.rewards.') &&
      permissionCode !== 'admin.rewards.read')
  )
    return permissionCodes.includes('*');
  const parts = permissionCode.split('.');
  for (let i = parts.length - 1; i > 0; i--) {
    const wildcard = parts.slice(0, i).join('.') + '.*';
    if (permissionCodes.includes(wildcard)) return true;
  }
  if (permissionCodes.includes('*')) return true;
  return false;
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
