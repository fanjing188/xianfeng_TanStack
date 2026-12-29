import { createFileRoute } from '@tanstack/react-router';
import { businessSession } from '@/server/guest/identity';
import { userFeatureEnabled } from '@/server/user-features';
import { getUserOrderHistory } from '@/server/user/orders';
import { readUserListParams } from '@/server/user/pagination';

import { respErr, respPage } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    if (!(await userFeatureEnabled('payments_enabled')))
      return respErr('Not found', { status: 404 });
    const session = await businessSession(request, 'read');
    if (!session?.user) return respErr('Unauthorized');

    const { searchParams } = new URL(request.url);
    const { items, total } = await getUserOrderHistory({
      ...readUserListParams(searchParams),
      userId: session.user.id,
      paymentType: searchParams.get('paymentType'),
      status: searchParams.get('status'),
    });
    return respPage(items, total);
  } catch {
    return respErr('Internal error');
  }
}

export const Route = createFileRoute('/api/user/orders')({
  server: {
    handlers: { GET },
  },
});
