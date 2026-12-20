import { AtomicGuardError } from '@/core/db/atomic';
import {
  assignPermissionsToRole,
  getRolePermissions,
} from '@/modules/rbac/service';
import { respData, respErr, respOk } from '@/lib/resp';

import { beyondCeiling, permissionCodes } from '../ceiling';
import type { AdminHandlerContext } from '../types';

export async function GET({ request, actor }: AdminHandlerContext) {
  try {
    const { searchParams } = new URL(request.url);
    const roleId = searchParams.get('roleId');
    if (!roleId) return respErr('roleId is required');
    const perms = await getRolePermissions(roleId);
    return respData(perms);
  } catch (error: any) {
    return respErr(error.message || 'Internal error');
  }
}

export async function PUT({ request, actor }: AdminHandlerContext) {
  try {
    const { roleId, permissionIds } = await request.json();
    if (!roleId) return respErr('roleId is required');
    const ids = [...new Set<string>(permissionIds)];
    const current = await getRolePermissions(roleId);
    const expected = [
      ...new Set<string>(
        current.map((row: { permissionId: string }) => row.permissionId)
      ),
    ];
    const uniqueIds = [...new Set([...ids, ...expected])];
    const codes = await permissionCodes(uniqueIds);
    if (codes.length !== uniqueIds.length)
      return respErr('One or more permissions no longer exist', {
        status: 400,
      });
    // Both what the role had (removing it) and what it gets (granting it)
    // must sit within the caller's own permissions.
    const denied = beyondCeiling(actor, codes);
    if (denied) return denied;
    await assignPermissionsToRole(roleId, ids, expected);
    return respOk();
  } catch (error) {
    if (error instanceof AtomicGuardError)
      return respErr(error.message, { status: 409 });
    return respErr('Internal error', { status: 500 });
  }
}
