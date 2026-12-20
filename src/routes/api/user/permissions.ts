import { createFileRoute } from '@tanstack/react-router';

import { getAuth } from '@/core/auth';
import { canAccessAdminPanel } from '@/core/auth/rbac';
import { getAdminPanelPath } from '@/config/admin-panel';
import { getUserPermissionCodes } from '@/modules/rbac/service';
import { respData, respErr } from '@/lib/resp';

const privateResponse = {
  headers: { 'Cache-Control': 'private, no-store' },
};

async function GET({ request }: { request: Request }) {
  try {
    const auth = getAuth();
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session?.user) return respErr('Unauthorized', privateResponse);

    const isAdmin = canAccessAdminPanel(
      await getUserPermissionCodes(session.user.id)
    );
    return respData(
      isAdmin ? { isAdmin, adminPanelPath: getAdminPanelPath() } : { isAdmin },
      privateResponse
    );
  } catch (error: any) {
    return respErr(error.message || 'Internal error', privateResponse);
  }
}

export const Route = createFileRoute('/api/user/permissions')({
  server: {
    handlers: { GET },
  },
});
