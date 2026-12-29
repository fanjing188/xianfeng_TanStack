import { createFileRoute } from '@tanstack/react-router';

import { getAuth } from '@/core/auth';
import { isUserEmailVerified } from '@/modules/user/profile';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData, respErr } from '@/lib/resp';

/**
 * POST /api/user/is-email-verified
 *
 * Authenticated-only. Returns whether the requesting user's own email has been
 * verified. Lookup is keyed by the SESSION user id, not the request body —
 * this prevents the endpoint from being used as a user-enumeration oracle.
 */
async function POST({ request }: { request: Request }) {
  const throttle = {
    intervalMs: 1000,
    keyPrefix: 'is-email-verified',
  };
  const limited = enforceMinIntervalRateLimit(request, throttle);
  if (limited) return limited;

  try {
    const auth = getAuth();
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session?.user) {
      return respErr('Unauthorized');
    }
    const userLimited = enforceMinIntervalRateLimit(request, {
      ...throttle,
      extraKey: session.user.id,
    });
    if (userLimited) return userLimited;

    const emailVerified = await isUserEmailVerified(session.user.id);
    return respData({ emailVerified });
  } catch {
    return respErr('check email verified failed');
  }
}

export const Route = createFileRoute('/api/user/is-email-verified')({
  server: {
    handlers: { POST },
  },
});
