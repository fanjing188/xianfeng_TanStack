import type { RewardConfig } from '@/lib/rewards';

const dayMs = 86400000;
export function windowFor(c: RewardConfig, now: number) {
  const local = now + c.offset * 60000;
  const day = new Date(local).toISOString().slice(0, 10);
  const midnight = (Math.floor(local / dayMs) + 1) * dayMs - c.offset * 60000;
  const reset = new Date(midnight).toISOString();
  const expiresAt =
    c.expiry === 'today'
      ? reset
      : c.expiry === 'days'
        ? new Date(now + c.days * dayMs).toISOString()
        : c.expiry === 'fixed'
          ? new Date(c.until).toISOString()
          : null;
  return { day, period: c.kind === 'daily' ? day : 'once', reset, expiresAt };
}
export function open(c: RewardConfig, now: number) {
  return Date.parse(c.start) <= now && (!c.end || now < Date.parse(c.end));
}

export function rewardClaimOpen(c: RewardConfig, status: string, now: number) {
  return status === 'active' && open(c, now);
}

export function rewardClaimHasBudget(
  c: RewardConfig,
  issued: number,
  dailyIssued: number
) {
  return (
    issued <= c.totalCap - c.amount && dailyIssued <= c.dailyCap - c.amount
  );
}
