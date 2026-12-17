import { createFileRoute } from '@tanstack/react-router';
import { claimReward } from '@/server/rewards/claim';
import { headers, rewardOwner } from '@/server/rewards/identity';
import { z } from 'zod';

import { getBalance } from '@/modules/credits/service';
import { respData, respErr } from '@/lib/resp';
import { readToolJson } from '@/components/tools/tool-api.server';

async function POST({ request }: { request: Request }) {
  try {
    const uid = await rewardOwner(request);
    if (typeof uid !== 'string') return uid;
    const { id } = z
      .object({ id: z.uuid() })
      .strict()
      .parse(await readToolJson(request, 1024));
    const result = await claimReward(id, uid);
    return respData({ ...result, balance: await getBalance(uid) }, { headers });
  } catch {
    return respErr('reward_unavailable', { headers, status: 409 });
  }
}
export const Route = createFileRoute('/api/rewards/claim')({
  server: { handlers: { POST } },
});
