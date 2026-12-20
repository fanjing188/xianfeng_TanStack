import { createFileRoute } from '@tanstack/react-router';
import { ActivityRiskError } from '@/server/guest/activity-risk';
import { claimReward, RewardDeviceRequired } from '@/server/rewards/claim';
import { headers, rewardOwner } from '@/server/rewards/identity';
import { z } from 'zod';

import { getBalance } from '@/modules/credits/service';
import { respData, respErr, respJson } from '@/lib/resp';
import { readToolJson } from '@/components/tools/tool-api.server';

async function POST({ request }: { request: Request }) {
  try {
    const uid = await rewardOwner(request);
    if (typeof uid !== 'string') return uid;
    const { id, token } = z
      .object({ id: z.uuid(), token: z.string().min(1).max(2048).optional() })
      .strict()
      .parse(await readToolJson(request, 4096));
    const result = await claimReward(id, uid, request, token);
    return respData({ ...result, balance: await getBalance(uid) }, { headers });
  } catch (error) {
    if (error instanceof RewardDeviceRequired)
      return respErr(error.message, {
        headers: { ...headers, 'Set-Cookie': error.cookie },
        status: 409,
      });
    if (error instanceof ActivityRiskError)
      return respJson(
        -1,
        error.code,
        error.siteKey ? { siteKey: error.siteKey } : undefined,
        { headers, status: 409 }
      );
    return respErr('reward_unavailable', { headers, status: 409 });
  }
}
export const Route = createFileRoute('/api/rewards/claim')({
  server: { handlers: { POST } },
});
