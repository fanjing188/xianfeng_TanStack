import { and, eq, exists, sql, type SQL } from 'drizzle-orm';

import {
  promotionCampaign,
  rewardCampaign,
  riskRule,
} from '@/config/db/schema';
import {
  riskConfig,
  riskDefaults,
  type RiskPolicy,
} from '@/lib/activity-admin';
import {
  activityPolicyRegistry,
  type ActivityPolicyRegistry,
} from '@/lib/activity-operations-v2';

import { db } from './db';
import { AtomicGuardError, guard, type AtomicStep } from './db/atomic';
import { row } from './guest-ledger';

const policyId = 'activity-risk-v5';
export const activityRiskWhere = eq(riskRule.id, policyId);
export const policyGuard = (revision: number) =>
  activityScopeGuard(eq(riskRule.revision, revision), 'activity_risk_changed');

export async function ensureActivityRiskRow() {
  const stored = await row(riskRule, policyId);
  if (stored) return stored;
  // A missing row cannot be locked on PostgreSQL. Read-only callers never
  // create it, and concurrent initialization must preserve the winner.
  try {
    const initial = {
      id: policyId,
      revision: 0,
      data: JSON.stringify(riskDefaults),
    };
    await db().insert(riskRule).values(initial);
    return initial;
  } catch (error) {
    const winner = await row(riskRule, policyId);
    if (!winner) throw error;
    return winner;
  }
}

export async function activityRiskPolicy(ensure = false): Promise<RiskPolicy> {
  const stored = ensure
    ? await ensureActivityRiskRow()
    : await row(riskRule, policyId);
  return {
    revision: stored?.revision ?? 0,
    ...(stored ? riskConfig.parse(JSON.parse(stored.data)) : riskDefaults),
  };
}

// Campaign deletions and scope writes lock this stable row before locking
// campaign rows. A guard on a campaign alone passes if that row was deleted.
export function activityScopeGuard(
  require: SQL,
  message: string,
  column: 'revision' | 'data' = 'revision'
) {
  return guard({
    table: riskRule,
    where: activityRiskWhere,
    column,
    require,
    message,
  });
}

export function matchingActivity(
  table: typeof promotionCampaign | typeof rewardCampaign,
  id: string,
  revision?: number
) {
  return exists(
    db()
      .select({ present: sql`1` })
      .from(table)
      .where(
        and(
          eq(table.id, id),
          revision === undefined ? undefined : eq(table.revision, revision)
        )
      )
  );
}

export async function unlinkedActivityGuard(
  ref: string,
  linked: string,
  conflict: string
) {
  const current = await activityRiskPolicy(true);
  if (current.refs.includes(ref)) throw new AtomicGuardError(linked);
  return activityScopeGuard(eq(riskRule.revision, current.revision), conflict);
}

const registryId = 'activity-risk-v2';
const registryWhere = eq(riskRule.id, registryId);
const emptyRegistry: ActivityPolicyRegistry = { policies: {}, bindings: {} };

export async function readActivityPolicyRegistry(ensure = false) {
  let stored = await row(riskRule, registryId);
  if (!stored && ensure) {
    await db()
      .insert(riskRule)
      .values({
        id: registryId,
        revision: 0,
        data: JSON.stringify(emptyRegistry),
      })
      .onConflictDoUpdate({ target: riskRule.id, set: { id: registryId } });
    stored = await row(riskRule, registryId);
    if (!stored) throw new Error('activity_policy_unavailable');
  }
  return {
    revision: stored?.revision ?? 0,
    registry: stored
      ? activityPolicyRegistry.parse(JSON.parse(stored.data))
      : emptyRegistry,
  };
}

export function registryGuard(revision: number) {
  return guard({
    table: riskRule,
    where: registryWhere,
    column: 'revision',
    require: eq(riskRule.revision, revision),
    message: 'activity_policy_conflict',
  });
}

export function planActivityPolicyRegistry(
  revision: number,
  registry: ActivityPolicyRegistry
) {
  const data = JSON.stringify(activityPolicyRegistry.parse(registry));
  return (q: any): AtomicStep[] => [
    registryGuard(revision),
    q
      .update(riskRule)
      .set({ revision: revision + 1, data })
      .where(registryWhere),
  ];
}

export async function guardLegacyActivityWrite(ref: string) {
  const { registry, revision } = await readActivityPolicyRegistry(true);
  if (registry.bindings[ref] || registry.options?.[ref])
    throw new AtomicGuardError('activity_confirmation_required');
  return registryGuard(revision);
}

export async function planRemoveActivityPolicy(ref: string) {
  const { revision, registry } = await readActivityPolicyRegistry(true);
  if (!registry.bindings[ref] && !registry.options?.[ref])
    return () => [registryGuard(revision)];
  const bindings = { ...registry.bindings };
  const options = { ...registry.options };
  delete bindings[ref];
  delete options[ref];
  return planActivityPolicyRegistry(revision, {
    ...registry,
    options,
    bindings,
  });
}
