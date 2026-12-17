import { createHash } from 'node:crypto';

import { planGrant } from '@/modules/credits/service';
import { redeem } from '@/modules/rewards/service';

export function claimReward(id: string, userId: string) {
  return redeem(id, userId, ({ amount, kind, period, title, expiresAt }) => {
    const transactionNo =
      'reward_' +
      createHash('sha256')
        .update(JSON.stringify([id, userId, period]))
        .digest('hex');
    const grant = planGrant({
      userId,
      credits: amount,
      scene: kind === 'daily' ? 'daily_checkin' : 'campaign_reward',
      transactionNo,
      description: title,
      expiresAt: expiresAt ? new Date(expiresAt) : null,
    });
    return { creditId: grant.newCredit.id, step: grant.step };
  });
}
