import { and, desc, eq, gte, like, lt } from 'drizzle-orm';
import type { z } from 'zod';

import {
  activityRiskPolicy,
  activityRiskWhere,
  ensureActivityRiskRow,
  policyGuard,
  readActivityPolicyRegistry,
  registryGuard,
} from '@/core/activity-risk-policy';
import { db } from '@/core/db';
import { atomic, type guard } from '@/core/db/atomic';
import { ensureCounter, row } from '@/core/guest-ledger';
import { promotionUsage, riskEvent, riskRule } from '@/config/db/schema';
import {
  beijingDay,
  riskConfig,
  riskDecision,
  riskRef,
  type riskEventFilters,
  type RiskPolicy,
  type RiskSignal,
} from '@/lib/activity-admin';
import {
  decideActivityPolicy,
  resolveActivityPolicy,
} from '@/lib/activity-operations-v2';

import { audit, digest, network } from './shared';
import { hasTurnstileSecret, verifyTurnstile } from './turnstile';

export { activityRiskPolicy } from '@/core/activity-risk-policy';

export async function saveActivityRisk(
  { revision, ...input }: RiskPolicy,
  scopes: ReturnType<typeof guard>[]
) {
  const config = riskConfig.parse(input);
  await ensureActivityRiskRow();
  await atomic((q) => [
    policyGuard(revision),
    ...scopes,
    q
      .update(riskRule)
      .set({ revision: revision + 1, data: JSON.stringify(config) })
      .where(activityRiskWhere),
  ]);
}

type RiskCode =
  | 'activity_risk_blocked'
  | 'activity_risk_unavailable'
  | 'activity_risk_changed'
  | 'challenge_required';
export class ActivityRiskError extends Error {
  constructor(
    public code: RiskCode,
    public siteKey?: string
  ) {
    super(code);
  }
}

export async function checkActivityRisk(
  ref: string,
  request: Request | undefined,
  device: string,
  write = false
) {
  const [config, { registry, revision }] = await Promise.all([
    activityRiskPolicy(write),
    readActivityPolicyRegistry(write),
  ]);
  const day = beijingDay();
  const checks = [policyGuard(config.revision), registryGuard(revision)];
  const counters: [string, number][] = [];
  const binding = registry.bindings[ref];
  const memberOnly = registry.options?.[ref]?.memberOnly ?? false;
  const rule = resolveActivityPolicy(registry, binding);
  const legacy = riskDecision(config, ref, true, 0, 0);
  if (!binding && legacy.result !== 'allow')
    return {
      day,
      checks,
      counters,
      decision: legacy,
      ref,
      memberOnly,
      managed: Boolean(binding),
      subject: '',
    };
  const ip = request ? network(request) : '';
  if (!ip || !device || (binding && !rule))
    return {
      day,
      checks,
      counters,
      ref,
      memberOnly,
      managed: Boolean(binding),
      subject: '',
      decision: { result: 'unavailable' as const, signal: 'identity' as const },
    };
  const deviceId = digest('v5:device:' + device);
  const ids = [`v5:${ref}:${day}:d:${deviceId}`, `v5:${ref}:${day}:n:${ip}`];
  const [d, n] = await Promise.all(
    ids.map(async (id) => (await row(promotionUsage, id))?.used ?? 0)
  );
  const verdict = rule
    ? decideActivityPolicy(rule, d, n)
    : riskDecision(config, ref, true, d, n);
  const verified = verdict.result === 'verify';
  counters.push(
    [ids[0], rule?.device ?? (verified ? 2_147_483_647 : config.device)],
    [ids[1], verified ? 2_147_483_647 : (rule?.ip ?? config.ip)]
  );
  // Event identifiers are scoped to a single activity and Beijing day.
  const subject = digest(
    JSON.stringify([
      'v5:event',
      day,
      ref,
      'signal' in verdict && verdict.signal === 'ip' ? ip : deviceId,
    ])
  ).slice(0, 12);
  return {
    day,
    checks,
    counters,
    decision: { signal: undefined, ...verdict },
    ref,
    memberOnly,
    managed: Boolean(binding),
    subject,
  };
}

type Assessment = Awaited<ReturnType<typeof checkActivityRisk>>;
const results = [
  'blocked',
  'required',
  'rejected',
  'unavailable',
  'verified',
] as const;
type Outcome = (typeof results)[number];
const signals: RiskSignal[] = ['device', 'ip', 'both', 'identity'];
async function riskAudit(result: Assessment, outcome: Outcome) {
  await audit(
    result.subject || 'unavailable',
    ['v5', result.ref, result.decision.signal, outcome].join('|')
  ).catch(() => {});
}

export function activityChallengeOutcome(
  verdict: Assessment['decision']['result'],
  base: boolean,
  ready: boolean,
  managed: boolean
) {
  if (verdict === 'block' || verdict === 'unavailable') return verdict;
  if ((verdict === 'verify' || (base && managed)) && !ready)
    return 'unavailable';
  return base || verdict === 'verify' ? 'verify' : 'allow';
}

export async function authorizeActivityRisk(
  result: Assessment,
  token: string | undefined,
  siteKey: string,
  action: 'guest_trial' | 'reward_claim',
  base = false
) {
  const verdict = result.decision.result;
  const outcome = activityChallengeOutcome(
    verdict,
    base,
    !!siteKey.trim() && hasTurnstileSecret(),
    result.managed
  );
  if (outcome === 'unavailable' || outcome === 'block') {
    await riskAudit(result, outcome === 'block' ? 'blocked' : 'unavailable');
    throw new ActivityRiskError(
      outcome === 'block'
        ? 'activity_risk_blocked'
        : 'activity_risk_unavailable'
    );
  }
  if (outcome === 'verify') {
    if (!(await verifyTurnstile(token, action))) {
      if (verdict === 'verify')
        await riskAudit(result, token ? 'rejected' : 'required');
      throw new ActivityRiskError('challenge_required', siteKey);
    }
    if (verdict === 'verify') await riskAudit(result, 'verified');
    return true;
  }
  return false;
}

export async function primeRiskCounters(counters: Assessment['counters']) {
  await Promise.all(counters.map(([id]) => ensureCounter(id)));
}

export async function activityRiskEvents(
  filter: z.infer<typeof riskEventFilters> = {}
) {
  const { ref, from, until, signal, outcome, page } = filter;
  const reason = `v5|${ref ? riskRef.parse(ref) : '%'}|${signal ?? '%'}|${outcome ?? '%'}`;
  const stored: (typeof riskEvent.$inferSelect)[] = await db()
    .select()
    .from(riskEvent)
    .where(
      and(
        like(riskEvent.reason, reason),
        from ? gte(riskEvent.created, from) : undefined,
        until ? lt(riskEvent.created, until) : undefined
      )
    )
    .orderBy(desc(riskEvent.created), desc(riskEvent.id))
    .limit(50)
    .offset(((page ?? 1) - 1) * 50);
  return stored.flatMap(({ id, owner, created, reason }) => {
    const [, ref, signal, outcome] = reason.split('|');
    if (
      !riskRef.safeParse(ref).success ||
      !signals.includes(signal as RiskSignal) ||
      !results.includes(outcome as Outcome)
    )
      return [];
    return [
      {
        id,
        ref,
        signal: signal as RiskSignal,
        outcome: outcome as Outcome,
        subject: /^[0-9a-f]{12}$/.test(owner) ? owner : null,
        created,
      },
    ];
  });
}
