import { createFileRoute } from '@tanstack/react-router';
import { headers, rewardOwner } from '@/server/rewards/identity';
import { z } from 'zod';

import { history } from '@/modules/rewards/service';
import { respData, respErr } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    const uid = await rewardOwner(request);
    if (typeof uid !== 'string') return uid;
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(100000)
      .parse(new URL(request.url).searchParams.get('page') ?? 1);
    return respData(await history(uid, undefined, page), { headers });
  } catch {
    return respErr('reward_unavailable', { headers, status: 400 });
  }
}
export const Route = createFileRoute('/api/rewards/history')({
  server: { handlers: { GET } },
});
