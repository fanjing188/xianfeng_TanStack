import { createFileRoute } from '@tanstack/react-router';
import { businessSession } from '@/server/guest/identity';
import { userFeatureEnabled } from '@/server/user-features';
import { readUserListParams } from '@/server/user/pagination';

import { listUserSubscriptions } from '@/modules/subscriptions/user-history';
import { respErr, respPage } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    if (!(await userFeatureEnabled('billing_enabled')))
      return respErr('Not found', { status: 404 });
    const session = await businessSession(request, 'read');
    if (!session?.user) return respErr('Unauthorized');

    const { searchParams } = new URL(request.url);
    const { items, total } = await listUserSubscriptions({
      ...readUserListParams(searchParams),
      userId: session.user.id,
      status: searchParams.get('status'),
    });
    return respPage(items, total);
  } catch {
    return respErr('Internal error');
  }
}

export const Route = createFileRoute('/api/user/subscriptions/')({
  server: {
    handlers: { GET },
  },
});
