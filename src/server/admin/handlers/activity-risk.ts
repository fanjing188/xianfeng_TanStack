import { capabilities } from '@/product/capabilities';
import {
  activityRiskEvents,
  activityRiskPolicy,
  saveActivityRisk,
} from '@/server/guest/activity-risk';
import { policy, trustedHeader } from '@/server/guest/shared';
import { hasTurnstileSecret } from '@/server/guest/turnstile';
import { and, type SQL } from 'drizzle-orm';

import {
  activityScopeGuard,
  matchingActivity,
  readActivityPolicyRegistry,
} from '@/core/activity-risk-policy';
import { db } from '@/core/db';
import { AtomicGuardError } from '@/core/db/atomic';
import { engineForRewardKind } from '@/config/activity-engines';
import { promotionCampaign, rewardCampaign } from '@/config/db/schema';
import {
  campaignStatus,
  riskDecision,
  riskEventFilters,
  riskRef,
  riskSimulation,
  riskWrite,
  type RiskActivity,
  type RiskReport,
} from '@/lib/activity-admin';
import { activityTiming } from '@/lib/activity-expiry';
import {
  decideActivityPolicy,
  resolveActivityPolicy,
} from '@/lib/activity-operations-v2';
import { builtinActivityTypeId } from '@/lib/activity-types';
import { campaignSchema } from '@/lib/guest-policy';
import { respData, respErr } from '@/lib/resp';
import { rewardConfig } from '@/lib/rewards';

import type { AdminHandlerContext } from '../types';

const headers = { 'Cache-Control': 'private, no-store' };
function parseScopeConfig<T>(
  schema: { parse: (value: unknown) => T },
  data: string
): T | undefined {
  try {
    return schema.parse(JSON.parse(data));
  } catch {
    return undefined;
  }
}

async function scopes() {
  const now = Date.now();
  const [site, guests, rewards] = await Promise.all([
    policy(),
    db().select().from(promotionCampaign) as Promise<
      (typeof promotionCampaign.$inferSelect)[]
    >,
    capabilities.credits
      ? (db().select().from(rewardCampaign) as Promise<
          (typeof rewardCampaign.$inferSelect)[]
        >)
      : [],
  ]);
  const activity = (
    ref: string,
    kind: RiskActivity['kind'],
    typeId: string,
    en: string,
    zh: string,
    input: Parameters<typeof campaignStatus>[0],
    revision: number,
    disabled = false
  ) => {
    const state = campaignStatus(input, now, false, false);
    const { archived } = activityTiming(state, input.end, now);
    return {
      ref,
      kind,
      typeId,
      en,
      zh,
      status: archived
        ? 'ended'
        : state === 'active' && disabled
          ? 'disabled'
          : state,
      archived,
      revision,
    };
  };
  return {
    site,
    activities: [
      ...guests.flatMap((row) => {
        const ref = 'guest:' + row.id;
        if (!riskRef.safeParse(ref).success) return [];
        const c = parseScopeConfig(campaignSchema, row.data);
        if (!c) return [];
        return activity(
          ref,
          'guest',
          c.typeId ?? builtinActivityTypeId('guest_trial'),
          c.name,
          c.name,
          c,
          row.revision,
          !site.submit || site.paused
        );
      }),
      ...rewards.flatMap((row) => {
        const ref = 'reward:' + row.id;
        if (!riskRef.safeParse(ref).success) return [];
        const c = parseScopeConfig(rewardConfig, row.config);
        if (!c) return [];
        return activity(
          ref,
          c.kind,
          c.typeId ?? builtinActivityTypeId(engineForRewardKind(c.kind)),
          c.en,
          c.zh,
          { ...c, status: row.status },
          row.revision
        );
      }),
    ],
  };
}
export async function read() {
  const [current, registry, events, v2] = await Promise.all([
    activityRiskPolicy(),
    scopes(),
    activityRiskEvents(),
    readActivityPolicyRegistry(),
  ]);
  const siteKey = !!registry.site.siteKey.trim();
  const turnstileSecret = hasTurnstileSecret();
  const value: RiskReport = {
    policy: current,
    registry: v2.registry,
    registryRevision: v2.revision,
    applicable: registry.activities.map(
      ({ revision: _revision, ...activity }) => activity
    ),
    ready: {
      network: !!trustedHeader(),
      verification: siteKey && turnstileSecret,
      siteKey,
      turnstileSecret,
    },
    events,
  };
  return respData(value, { headers });
}
export async function write({ request }: AdminHandlerContext) {
  const input = riskWrite.parse(await request.json());
  const [registry, current] = await Promise.all([
    scopes(),
    activityRiskPolicy(),
  ]);
  if (current.revision !== input.revision)
    return respErr('activity_risk_conflict', { status: 409, headers });
  const matches: SQL[] = [];
  for (const ref of input.refs) {
    const match = registry.activities.find((scope) => scope.ref === ref);
    if (!match || (match.archived && !current.refs.includes(ref)))
      return respErr('activity_risk_scope', { status: 409, headers });
    const table = match.kind === 'guest' ? promotionCampaign : rewardCampaign;
    matches.push(matchingActivity(table, ref.split(':')[1], match.revision));
  }
  // Recheck existence and revision after taking the same policy lock used by
  // campaign edits and deletions. Keep batches below D1's 100 binding limit.
  const checks = [];
  for (let offset = 0; offset < matches.length; offset += 40) {
    checks.push(
      activityScopeGuard(
        and(...matches.slice(offset, offset + 40))!,
        'activity_risk_conflict',
        'data'
      )
    );
  }
  try {
    await saveActivityRisk(input, checks);
    return respData({ revision: input.revision + 1 }, { headers });
  } catch (error) {
    if (error instanceof AtomicGuardError)
      return respErr('activity_risk_conflict', { status: 409, headers });
    throw error;
  }
}
export async function simulate({ request }: AdminHandlerContext) {
  const input = riskSimulation.parse(
    Object.fromEntries(new URL(request.url).searchParams)
  );
  const [config, registry, v2] = await Promise.all([
    activityRiskPolicy(),
    scopes(),
    readActivityPolicyRegistry(),
  ]);
  const activity = registry.activities.find((item) => item.ref === input.ref);
  if (!activity)
    return respErr('activity_risk_scope', { status: 404, headers });
  const rule = resolveActivityPolicy(
    v2.registry,
    v2.registry.bindings[input.ref]
  );
  if (rule) {
    const verdict =
      activity.status === 'active'
        ? decideActivityPolicy(rule, input.device, input.ip)
        : { result: 'inactive' };
    return respData(
      verdict.result === 'verify' &&
        (!registry.site.siteKey.trim() || !hasTurnstileSecret())
        ? { ...verdict, result: 'unavailable' }
        : verdict,
      { headers }
    );
  }
  return respData(
    riskDecision(
      config,
      input.ref,
      activity.status === 'active',
      input.device,
      input.ip
    ),
    { headers }
  );
}

export async function events({ request }: AdminHandlerContext) {
  const input = riskEventFilters.parse(
    Object.fromEntries(new URL(request.url).searchParams)
  );
  return respData(await activityRiskEvents(input), { headers });
}
