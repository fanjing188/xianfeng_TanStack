import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  ActivityRiskError,
  activityRiskPolicy,
  authorizeActivityRisk,
  checkActivityRisk,
  primeRiskCounters,
} from '@/server/guest/activity-risk';
import { digest, network, policy } from '@/server/guest/shared';
import { z } from 'zod';

import {
  activityMembershipGuard,
  currentActivityMembership,
} from '@/core/activity-membership';
import { readActivityPolicyRegistry } from '@/core/activity-risk-policy';
import { AtomicGuardError } from '@/core/db/atomic';
import { take } from '@/core/guest-ledger';
import { envConfigs } from '@/config';
import { planGrant } from '@/modules/credits/service';
import { redeem } from '@/modules/rewards/service';
import { beijingDay } from '@/lib/activity-admin';
import { getCookieFromHeader } from '@/lib/cookie';

export class RewardDeviceRequired extends Error {
  constructor(public cookie: string) {
    super('reward_device_required');
  }
}

const https = new URL(envConfigs.app_url).protocol === 'https:';
const cookieName = (https ? '__Host-' : '') + 'reward-device-v5';
const signDevice = (id: string) => digest('reward-device-v5:' + id);

function browserDevice(request: Request) {
  const raw =
    getCookieFromHeader(request.headers.get('cookie'), cookieName) ?? '';
  const [id, signature, extra] = raw.split('.');
  if (
    extra === undefined &&
    z.uuid().safeParse(id).success &&
    /^[a-f0-9]{64}$/.test(signature ?? '') &&
    timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(signDevice(id), 'hex')
    )
  )
    return id;
  if (
    !https &&
    !['localhost', '127.0.0.1', '[::1]'].includes(
      new URL(envConfigs.app_url).hostname
    )
  )
    throw new ActivityRiskError('activity_risk_unavailable');
  const next = randomUUID();
  throw new RewardDeviceRequired(
    `${cookieName}=${next}.${signDevice(next)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${https ? '; Secure' : ''}`
  );
}

export async function claimReward(
  id: string,
  userId: string,
  request?: Request,
  token?: string
) {
  const ref = 'reward:' + id;
  let device = '';
  const verify = async (
    current: Awaited<ReturnType<typeof checkActivityRisk>>,
    supplied?: string
  ) => {
    const siteKey =
      current.decision.result === 'verify' ? (await policy()).siteKey : '';
    await authorizeActivityRisk(current, supplied, siteKey, 'reward_claim');
  };
  try {
    return await redeem(
      id,
      userId,
      ({ amount, kind, period, title, expiresAt }) => {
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
      },
      async () => {
        const [cfg, { registry }] = await Promise.all([
          activityRiskPolicy(),
          readActivityPolicyRegistry(),
        ]);
        if (
          request &&
          ((cfg.enabled && cfg.refs.includes(ref)) || registry.bindings[ref]) &&
          network(request)
        )
          device = browserDevice(request);
        const current = await checkActivityRisk(ref, request, device, true);
        // Use the snapshot guarded by the actual claim, even if an editor changed the audience while the device cookie was being checked.
        const membership = current.memberOnly
          ? await currentActivityMembership(userId)
          : undefined;
        if (current.memberOnly && !membership) throw new Error('forbidden');
        await verify(current, token);
        await primeRiskCounters(current.counters);
        if (current.day !== beijingDay())
          throw new ActivityRiskError('activity_risk_changed');
        return (q) => [
          ...current.checks,
          ...(membership ? [activityMembershipGuard(userId, membership)] : []),
          ...current.counters.flatMap(([key, max]) => take(q, key, max)),
        ];
      }
    );
  } catch (error) {
    if (error instanceof AtomicGuardError) {
      const current = await checkActivityRisk(ref, request, device);
      if (device) await verify(current);
    }
    throw error;
  }
}
