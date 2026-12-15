import { createFileRoute } from '@tanstack/react-router';
import { businessSession } from '@/server/guest/identity';

import { getCurrentSubscription } from '@/modules/subscriptions/service';
import { respData, respErr } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    const session = await businessSession(request, 'read');
    if (!session?.user) return respErr('Unauthorized');

    const sub = await getCurrentSubscription(session.user.id);
    return respData(sub || null);
  } catch (error: any) {
    return respErr(error.message || 'Internal error');
  }
}

export const Route = createFileRoute('/api/user/subscriptions/current')({
  server: {
    handlers: { GET },
  },
});
