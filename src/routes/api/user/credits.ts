import { createFileRoute } from '@tanstack/react-router';
import { businessSession } from '@/server/guest/identity';
import { userFeatureEnabled } from '@/server/user-features';
import { getUserCreditHistory } from '@/server/user/credits';
import { readUserListParams } from '@/server/user/pagination';

import { respErr, respPage } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    if (!(await userFeatureEnabled('credits_enabled')))
      return respErr('Not found', { status: 404 });
    const session = await businessSession(request, 'read');
    if (!session?.user) return respErr('Unauthorized');

    const { searchParams } = new URL(request.url);
    const { items, total } = await getUserCreditHistory({
      ...readUserListParams(searchParams),
      userId: session.user.id,
      transactionType: searchParams.get('transactionType'),
    });
    return respPage(items, total);
  } catch {
    return respErr('Internal error');
  }
}

export const Route = createFileRoute('/api/user/credits')({
  server: {
    handlers: { GET },
  },
});
