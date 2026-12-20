import { and, eq, like, notExists, sql } from 'drizzle-orm';

import {
  engineForRewardKind,
  isRiskCapableEngine,
  type ActivityEngineKey,
} from '@/config/activity-engines';
import {
  promotionCampaign,
  rewardCampaign,
  riskRule,
} from '@/config/db/schema';
import { campaignStatus } from '@/lib/activity-admin';
import {
  builtinActivityTypeId,
  builtinActivityTypes,
  customActivityTypeSchema,
  isBuiltinActivityTypeId,
  type ActivityTypeCommand,
  type CustomActivityType,
} from '@/lib/activity-types';
import { campaignSchema } from '@/lib/guest-policy';
import { packPromoRegistryId, packPromoSchema } from '@/lib/pack-promo';
import { rewardConfig } from '@/lib/rewards';

import { db } from './db';
import { atomic, AtomicGuardError, guard } from './db/atomic';
import { row } from './guest-ledger';

const registryId = 'activity-types-v1';
const registry = eq(riskRule.id, registryId);
const packRegistry = eq(riskRule.id, packPromoRegistryId);
const registrySchema = customActivityTypeSchema.array().max(100);

async function ensureActivityTypesRow() {
  const stored = await row(riskRule, registryId);
  if (stored) return stored;
  const initial = { id: registryId, revision: 0, data: '[]' };
  try {
    await db().insert(riskRule).values(initial);
    return initial;
  } catch (error) {
    const winner = await row(riskRule, registryId);
    if (!winner) throw error;
    return winner;
  }
}

export async function readActivityTypesRegistry() {
  const stored = await row(riskRule, registryId);
  return {
    revision: stored?.revision ?? 0,
    items: stored ? registrySchema.parse(JSON.parse(stored.data)) : [],
  };
}

function activityTypesGuard(
  revision: number,
  column: 'revision' | 'data' = 'revision'
) {
  return guard({
    table: riskRule,
    where: registry,
    column,
    require: eq(riskRule.revision, revision),
    message: 'activity_type_conflict',
  });
}

export async function assertActivityTypeUsable(
  typeId: string | undefined,
  expectedEngine: ActivityEngineKey,
  allowDisabledId?: string
) {
  if (typeId === undefined || typeId === builtinActivityTypeId(expectedEngine))
    return;
  if (isBuiltinActivityTypeId(typeId))
    throw new AtomicGuardError('activity_type_engine_mismatch');
  const { revision, items } = await readActivityTypesRegistry();
  const type = items.find((item) => item.id === typeId);
  if (!type) throw new AtomicGuardError('activity_type_not_found');
  if (type.engine !== expectedEngine)
    throw new AtomicGuardError('activity_type_engine_mismatch');
  if (type.status === 'disabled' && typeId !== allowDisabledId)
    throw new AtomicGuardError('activity_type_disabled');
  return activityTypesGuard(revision, 'data');
}

export async function writeActivityTypesRegistry(
  command: ActivityTypeCommand,
  current: Awaited<ReturnType<typeof readActivityTypesRegistry>>
) {
  if (command.revision !== current.revision)
    throw new AtomicGuardError('activity_type_conflict');
  const items = [...current.items];
  const now = new Date().toISOString();
  let next: CustomActivityType | undefined;
  if (command.action === 'create') {
    if (items.length >= 100) throw new AtomicGuardError('activity_type_limit');
    next = customActivityTypeSchema.parse({
      ...command.type,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    });
    items.push(next);
  } else {
    const index = items.findIndex((type) => type.id === command.id);
    if (index < 0) throw new AtomicGuardError('activity_type_not_found');
    if (command.action === 'delete') items.splice(index, 1);
    else {
      next = customActivityTypeSchema.parse({
        ...items[index],
        ...(command.action === 'update'
          ? command.type
          : { status: command.status }),
        updatedAt: now,
      });
      items[index] = next;
    }
  }

  if (next) {
    const { id, slug } = next;
    if (
      builtinActivityTypes.some((type) => slug === type.slug) ||
      items.some((type) => id !== type.id && slug === type.slug)
    )
      throw new AtomicGuardError('activity_type_slug_taken');
    if (next.defaultRiskLink && !isRiskCapableEngine(next.engine))
      throw new AtomicGuardError('activity_type_risk_unsupported');
  }

  await ensureActivityTypesRow();
  await atomic((q) => [
    activityTypesGuard(command.revision),
    command.action === 'delete' && noTypeReferences(q, command.id),
    q
      .update(riskRule)
      .set({
        revision: command.revision + 1,
        data: JSON.stringify(items),
      })
      .where(registry),
  ]);
}

function noTypeReferences(q: ReturnType<typeof db>, id: string) {
  // All three writers serialize validated config via JSON.stringify. The
  // delimited UUID property cannot match a quoted string inside another value.
  const field = `%"typeId":${JSON.stringify(id)}%`;
  // Run in a separate statement after acquiring the registry lock. A
  // concurrent bind may have committed while PostgreSQL waited for the lock.
  return guard({
    table: riskRule,
    where: registry,
    column: 'data',
    require: and(
      notExists(
        q
          .select({ present: sql`1` })
          .from(promotionCampaign)
          .where(like(promotionCampaign.data, field))
      ),
      notExists(
        q
          .select({ present: sql`1` })
          .from(rewardCampaign)
          .where(like(rewardCampaign.config, field))
      ),
      notExists(
        q
          .select({ present: sql`1` })
          .from(riskRule)
          .where(and(packRegistry, like(riskRule.data, field)))
      )
    )!,
    message: 'activity_type_in_use',
  });
}

export async function activityTypeUsage(
  engines: ReadonlySet<ActivityEngineKey>
) {
  const [guests, rewards, pack] = await Promise.all([
    engines.has('guest_trial')
      ? (db()
          .select({ data: promotionCampaign.data })
          .from(promotionCampaign) as Promise<{ data: string }[]>)
      : [],
    engines.has('daily_checkin') || engines.has('once_claim')
      ? (db()
          .select({
            config: rewardCampaign.config,
            status: rewardCampaign.status,
          })
          .from(rewardCampaign) as Promise<
          { config: string; status: string }[]
        >)
      : [],
    engines.has('pack_bonus') ? row(riskRule, packPromoRegistryId) : undefined,
  ]);
  const now = Date.now();
  const counts = new Map<
    string,
    { usageCount: number; activeUsageCount: number }
  >();
  function count(
    engine: ActivityEngineKey,
    campaign: { typeId?: string; status: string; start: string; end: string }
  ) {
    if (!engines.has(engine)) return;
    const typeId = campaign.typeId ?? builtinActivityTypeId(engine);
    const entry = counts.get(typeId) ?? { usageCount: 0, activeUsageCount: 0 };
    entry.usageCount++;
    if (campaignStatus(campaign, now, false, false) === 'active')
      entry.activeUsageCount++;
    counts.set(typeId, entry);
  }
  function json(value: string): unknown {
    try {
      return JSON.parse(value);
    } catch {
      // Historical malformed campaigns are also skipped by the risk report.
      return undefined;
    }
  }
  for (const { data } of guests) {
    const campaign = campaignSchema.safeParse(json(data));
    if (campaign.success) count('guest_trial', campaign.data);
  }
  for (const { config, status } of rewards) {
    const campaign = rewardConfig.safeParse(json(config));
    if (campaign.success)
      count(engineForRewardKind(campaign.data.kind), {
        ...campaign.data,
        status,
      });
  }
  const promos = pack && json(pack.data);
  if (Array.isArray(promos)) {
    for (const promo of promos) {
      const campaign = packPromoSchema.safeParse(promo);
      if (campaign.success) count('pack_bonus', campaign.data);
    }
  }
  return counts;
}
