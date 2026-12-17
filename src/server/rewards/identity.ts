import { businessSession } from '@/server/guest/identity';
import { sameOrigin } from '@/server/guest/shared';

import { identity } from '@/modules/rewards/service';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respErr } from '@/lib/resp';

export const headers = { 'Cache-Control': 'private, no-store' };
export async function rewardOwner(request: Request) {
  if (!sameOrigin(request))
    return respErr('Forbidden', { status: 403, headers });
  const rate = (extraKey?: string) =>
    enforceMinIntervalRateLimit(request, {
      keyPrefix: 'rewards-' + request.method,
      intervalMs: request.method === 'POST' ? 250 : 40,
      extraKey,
    });
  const ip = rate();
  if (ip) return ip;
  const uid = (await businessSession(request, 'read'))?.user.id;
  if (!uid || (await identity(uid)) !== 'eligible')
    return respErr('Forbidden', { status: 403, headers });
  return rate(uid) || uid;
}
