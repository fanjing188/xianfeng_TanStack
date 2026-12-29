import { createFileRoute } from '@tanstack/react-router';
import { businessSession } from '@/server/guest/identity';
import { userFeatureEnabled } from '@/server/user-features';

import { getCurrentSubscription } from '@/modules/subscriptions/service';
import { respData, respErr } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    if (!(await userFeatureEnabled('billing_enabled')))
      return respErr('Not found', { status: 404 });
    const session = await businessSession(request, 'read');
    if (!session?.user) return respErr('Unauthorized');

    const sub = await getCurrentSubscription(session.user.id);
    return respData(sub || null);
  } catch {
    return respErr('Internal error');
  }
}

export const Route = createFileRoute('/api/user/subscriptions/current')({
  server: {
    handlers: { GET },
  },
});
