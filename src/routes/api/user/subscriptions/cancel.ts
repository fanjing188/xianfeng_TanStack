import { createFileRoute } from '@tanstack/react-router';
import { businessSession } from '@/server/guest/identity';
import { userFeatureEnabled } from '@/server/user-features';

import { cancelUserSubscription } from '@/modules/payment/service';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData, respErr } from '@/lib/resp';

async function POST({ request }: { request: Request }) {
  try {
    if (!(await userFeatureEnabled('billing_enabled')))
      return respErr('Not found', { status: 404 });
    if (request.headers.get('origin') !== new URL(request.url).origin)
      return respErr('Forbidden', { status: 403 });
    const throttle = { keyPrefix: 'cancel-subscription', intervalMs: 1000 };
    const limited = enforceMinIntervalRateLimit(request, throttle);
    if (limited) return limited;
    const session = await businessSession(request, 'read');
    if (!session?.user) return respErr('Unauthorized', { status: 401 });
    const userLimited = enforceMinIntervalRateLimit(request, {
      ...throttle,
      extraKey: session.user.id,
    });
    if (userLimited) return userLimited;

    const body = await request.json().catch(() => ({}));
    const subscriptionNo = body?.subscriptionNo;
    if (
      typeof subscriptionNo !== 'string' ||
      !subscriptionNo.trim() ||
      subscriptionNo.length > 256
    ) {
      return respErr('subscriptionNo is required');
    }

    const updated = await cancelUserSubscription({
      userId: session.user.id,
      subscriptionNo,
    });

    if (updated?.status) return respData({ status: updated.status });
  } catch {
    // Never forward provider errors or distinguish unknown and unowned IDs.
  }
  return respErr('Could not cancel subscription. Check billing and try again.');
}

export const Route = createFileRoute('/api/user/subscriptions/cancel')({
  server: {
    handlers: { POST },
  },
});
