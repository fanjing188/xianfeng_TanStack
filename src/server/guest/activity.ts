import { capabilities } from '@/product/capabilities';
import { getNetworkRiskSignal } from '@/server/traffic/collector';
import { eq, sql } from 'drizzle-orm';

import { readActivityPolicyRegistry } from '@/core/activity-risk-policy';
import { db } from '@/core/db';
import {
  atomic,
  AtomicGuardError,
  guard,
  type AtomicStep,
} from '@/core/db/atomic';
import {
  reserve,
  row,
  settlement,
  throttle,
  type Limits,
} from '@/core/guest-ledger';
import {
  promotionBudget as budget,
  promotionCampaign as campaigns,
  riskRule,
  promotionUsage as usage,
} from '@/config/db/schema';
import { markHumanVerified } from '@/modules/traffic/service';
import { beijingDay } from '@/lib/activity-admin';
import { campaignSchema, type Campaign } from '@/lib/guest-policy';

import {
  ActivityRiskError,
  authorizeActivityRisk,
  checkActivityRisk,
} from './activity-risk';
import type { Visitor } from './identity';
import { audit, network, policy, requireNetwork } from './shared';

export type Offer = {
  tool: string;
  model: string;
  spec: string;
  quantity: number;
  maxCost: number;
  reviewCost: number;
};
export type GuestAttempt = {
  visitor: Visitor;
  request: Request;
  offer: Offer;
  paid: boolean;
  token?: string;
};
export class Denied extends Error {}
const fits = (list: string[], v: string) => !list.length || list.includes(v);
export async function available() {
  const rows: (typeof campaigns.$inferSelect)[] = await db()
    .select()
    .from(campaigns);
  return rows
    .flatMap((row) => {
      try {
        const config = campaignSchema.safeParse(JSON.parse(row.data));
        return config.success
          ? [{ id: row.id, revision: row.revision, ...config.data }]
          : [];
      } catch {
        return [];
      }
    })
    .sort(
      (a, b) =>
        Number(!a.end) - Number(!b.end) ||
        (a.end && b.end ? Date.parse(a.end) - Date.parse(b.end) : 0) ||
        a.id.localeCompare(b.id)
    );
}
export function dayKey(zone: string, date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}
export function trialOpen(c: Campaign, now: number) {
  return (
    c.status === 'active' &&
    Date.parse(c.start) <= now &&
    (!c.end || now < Date.parse(c.end))
  );
}
export function eligible(c: Campaign, o: Offer, now = Date.now()) {
  return (
    trialOpen(c, now) &&
    fits(c.tools, o.tool) &&
    fits(c.models, o.model) &&
    fits(c.specs, o.spec) &&
    Number.isSafeInteger(o.quantity) &&
    o.quantity > 0 &&
    o.quantity <= c.quantity &&
    Number.isSafeInteger(o.maxCost) &&
    o.maxCost >= 0 &&
    o.maxCost <= c.maxCost
  );
}
export function trialUseCaps(c: Campaign) {
  return [c.n, c.n, c.ip, c.dayCount, c.totalCount ?? Infinity];
}

export function trialUsesRemaining(c: Campaign, counts: number[]) {
  return Math.min(...trialUseCaps(c).map((cap, i) => cap - (counts[i] ?? 0)));
}

export function guestNeedsChallenge(
  challenge: 'off' | 'first' | 'always',
  deviceUses: number,
  networkUses: number
) {
  return (
    challenge === 'always' ||
    (challenge === 'first' && (!deviceUses || networkUses > deviceUses))
  );
}

export async function guestCampaignCheckout(
  offer: Offer,
  quotedCampaign?: string
) {
  const site = await policy();
  if (!capabilities.billing || !site.purchase) return false;
  const selected = (await available()).find(
    (campaign) =>
      (!quotedCampaign || campaign.id === quotedCampaign) &&
      eligible(campaign, offer)
  );
  if (!selected) return false;
  const { registry } = await readActivityPolicyRegistry();
  // Existing sites showed the generic checkout entry on their active visitor campaigns.
  return registry.options?.['guest:' + selected.id]?.guestPurchase ?? true;
}
export async function quote(a: GuestAttempt, submit = false) {
  const cfg = await policy(),
    v = a.visitor,
    ip = network(a.request);
  const slot = 'slot:' + v.owner;
  const keys = ['device:' + v.device, 'ip:' + ip];
  const checks = [
    guard({
      table: riskRule,
      column: 'revision',
      where: eq(riskRule.id, 'site'),
      require: eq(riskRule.revision, cfg.revision),
      message: 'policy_changed',
    }),
  ];
  const limits: Limits = {
    slot,
    counters: [[slot, cfg.concurrency]],
    budgets: [],
    review: 0,
  };
  if (!cfg.submit && !(a.paid && v.linkedUser)) throw new Denied('disabled');
  if (a.paid)
    return {
      campaign: 'paid',
      remaining: 0,
      verify: false,
      baseVerify: false,
      siteKey: '',
      risk: undefined,
      trafficChallenge: false,
      cost: 0,
      limits,
      checks,
    };
  if (!ip || cfg.paused) throw new Denied('trial_unavailable');
  const trafficChallenge =
    capabilities.trafficAnalytics && getNetworkRiskSignal(ip).highRisk;
  for (const k of keys) {
    const rule = await row(riskRule, k);
    checks.push(
      guard({
        table: riskRule,
        column: 'revision',
        where: eq(riskRule.id, k),
        require: sql`${riskRule.data}<=${new Date().toISOString()}`,
        message: 'restricted',
      })
    );
    if (rule && Date.parse(rule.data) > Date.now())
      throw new Denied('restricted');
  }
  const day = dayKey(cfg.zone);
  for (const c of await available()) {
    if (!eligible(c, a.offer)) continue;
    const period = c.id + ':' + (c.daily ? day : 'all');
    const counterIds = [
      period + ':owner:' + v.owner,
      period + ':' + keys[0],
      period + ':' + keys[1],
      c.id + ':day:' + day,
      c.id + ':total',
    ];
    const counters: [string, number][] = trialUseCaps(c).flatMap((limit, i) =>
      Number.isFinite(limit) ? [[counterIds[i], limit]] : []
    );
    const budgets: [string, number][] = [
      ['site', cfg.budget],
      [c.id, c.budget],
      [c.id + ':' + day, c.dayBudget],
    ];
    const used = await Promise.all(
      counters.map(async ([k]) => (await row(usage, k))?.used ?? 0)
    );
    let remaining = trialUsesRemaining(c, used);
    for (const [k, max] of budgets) {
      const b = await row(budget, k);
      if (a.offer.maxCost > 0)
        remaining = Math.min(
          remaining,
          Math.floor((max - (b?.spent ?? 0) - (b?.held ?? 0)) / a.offer.maxCost)
        );
    }
    if (remaining < 1) continue;
    const baseVerify =
      trafficChallenge || guestNeedsChallenge(cfg.challenge, used[1], used[2]);
    checks.push(
      guard({
        table: campaigns,
        column: 'revision',
        where: eq(campaigns.id, c.id),
        require: eq(campaigns.revision, c.revision),
        message: 'campaign_changed',
      })
    );
    limits.counters.push(...counters);
    limits.budgets = budgets;
    limits.review = a.offer.reviewCost;
    const risk = submit
      ? await checkActivityRisk('guest:' + c.id, a.request, v.device, true)
      : undefined;
    return {
      end: c.end,
      day,
      zone: cfg.zone,
      campaign: c.id,
      campaignName: c.name,
      remaining,
      verify: baseVerify,
      baseVerify,
      siteKey: cfg.siteKey,
      risk,
      trafficChallenge,
      cost: a.offer.maxCost,
      limits,
      checks,
    };
  }
  throw new Denied('trial_exhausted');
}
export async function admit(
  id: string,
  a: GuestAttempt,
  charge?: (q: any) => AtomicStep[]
) {
  const owner = a.visitor.owner;
  try {
    await throttle('attempt:' + owner, 12, 60000);
    if (!a.paid)
      await throttle('try-ip:' + requireNetwork(a.request), 60, 60000);
    const x = await quote(a, true);
    if (x.risk) {
      if (x.trafficChallenge)
        await audit(owner, 'traffic_automated_challenge').catch(() => {});
      if (
        (await authorizeActivityRisk(
          x.risk,
          a.token,
          x.siteKey,
          'guest_trial',
          x.baseVerify
        )) &&
        capabilities.trafficAnalytics
      )
        await markHumanVerified(network(a.request));
      if (beijingDay() !== x.risk.day) throw new Denied('campaign_changed');
      x.limits.counters.push(...x.risk.counters);
      x.checks.unshift(...x.risk.checks);
    }
    if (
      x.zone &&
      ((x.end && Date.parse(x.end) <= Date.now()) || dayKey(x.zone) !== x.day)
    )
      throw new Denied('campaign_changed');
    try {
      await reserve(id, owner, x.campaign, x.cost, x.limits, x.checks, charge);
    } catch (error) {
      if (error instanceof AtomicGuardError && x.risk) {
        const current = await checkActivityRisk(
          x.risk.ref,
          a.request,
          a.visitor.device
        );
        await authorizeActivityRisk(
          current,
          undefined,
          x.siteKey,
          'guest_trial'
        );
      }
      throw error;
    }
    return {
      reviewLimit: x.limits.review,
      campaign: x.campaignName
        ? { id: x.campaign, name: x.campaignName }
        : undefined,
    };
  } catch (e) {
    const reason =
      e instanceof Denied || e instanceof ActivityRiskError
        ? e.message
        : e instanceof AtomicGuardError
          ? 'limit_reached'
          : 'trial_unavailable';
    if (!(e instanceof ActivityRiskError))
      await audit(owner, reason).catch(() => {});
    throw new Denied(reason);
  }
}
export async function rejectReservation(
  id: string,
  cost: number,
  refund?: (q: any) => AtomicStep[]
) {
  const steps = await settlement(id, false, cost);
  await atomic((q) => {
    const release = steps(q);
    return release.length ? [...release, ...(refund?.(q) ?? [])] : [];
  });
}
