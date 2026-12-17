import { capabilities } from '@/product/capabilities';
import { getNetworkRiskSignal } from '@/server/traffic/collector';
import { eq, sql } from 'drizzle-orm';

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
import { envConfigs } from '@/config';
import {
  promotionBudget as budget,
  promotionCampaign as campaigns,
  riskRule,
  promotionUsage as usage,
} from '@/config/db/schema';
import { markHumanVerified } from '@/modules/traffic/service';
import { campaignSchema, type Campaign } from '@/lib/guest-policy';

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
    .map((r) => ({
      id: r.id,
      revision: r.revision,
      ...campaignSchema.parse(JSON.parse(r.data)),
    }))
    .sort((a, b) => a.end.localeCompare(b.end) || a.id.localeCompare(b.id));
}
export function dayKey(zone: string, date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}
export function eligible(c: Campaign, o: Offer, now = Date.now()) {
  return (
    c.status === 'active' &&
    Date.parse(c.start) <= now &&
    Date.parse(c.end) > now &&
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
async function challenge(token?: string) {
  if (!token || token.length > 2048 || !process.env.TURNSTILE_SECRET_KEY)
    return false;
  const res = await fetch(
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    {
      method: 'POST',
      body: new URLSearchParams({
        secret: process.env.TURNSTILE_SECRET_KEY,
        response: token,
      }),
      signal: AbortSignal.timeout(5000),
    }
  );
  const data = (await res.json()) as {
    success: boolean;
    hostname: string;
    action: string;
  };
  return (
    res.ok &&
    data.success &&
    data.hostname === new URL(envConfigs.app_url).hostname &&
    data.action === 'guest_trial'
  );
}
export async function quote(a: GuestAttempt) {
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
    const counters: [string, number][] = [
      [period + ':owner:' + v.owner, c.n],
      [period + ':' + keys[0], c.n],
      [period + ':' + keys[1], c.ip],
      [c.id + ':day:' + day, c.dayCount],
    ];
    const budgets: [string, number][] = [
      ['site', cfg.budget],
      [c.id, c.budget],
      [c.id + ':' + day, c.dayBudget],
    ];
    const used = await Promise.all(
      counters.map(async ([k]) => (await row(usage, k))?.used ?? 0)
    );
    let remaining = Math.min(...counters.map(([, max], i) => max - used[i]));
    for (const [k, max] of budgets) {
      const b = await row(budget, k);
      if (a.offer.maxCost > 0)
        remaining = Math.min(
          remaining,
          Math.floor((max - (b?.spent ?? 0) - (b?.held ?? 0)) / a.offer.maxCost)
        );
    }
    if (remaining < 1) continue;
    const verify =
      trafficChallenge ||
      cfg.challenge === 'always' ||
      (cfg.challenge === 'first' && (!used[1] || used[2] > used[1]));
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
    return {
      end: c.end,
      day,
      zone: cfg.zone,
      campaign: c.id,
      remaining,
      verify,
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
    const x = await quote(a);
    if (x.verify) {
      if (x.trafficChallenge)
        await audit(owner, 'traffic_automated_challenge').catch(() => {});
      if (!(await challenge(a.token))) throw new Denied('challenge_required');
      if (capabilities.trafficAnalytics)
        await markHumanVerified(network(a.request));
    }
    if (
      x.end &&
      x.zone &&
      (Date.parse(x.end) <= Date.now() || dayKey(x.zone) !== x.day)
    )
      throw new Denied('campaign_changed');
    await reserve(id, owner, x.campaign, x.cost, x.limits, x.checks, charge);
    return x.limits.review;
  } catch (e) {
    const reason =
      e instanceof Denied
        ? e.message
        : e instanceof AtomicGuardError
          ? 'limit_reached'
          : 'trial_unavailable';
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
