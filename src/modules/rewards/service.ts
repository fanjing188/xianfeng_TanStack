import {
  and,
  countDistinct,
  desc,
  eq,
  gte,
  lt,
  lte,
  notExists,
  sql,
} from 'drizzle-orm';

import { currentActivityMembership } from '@/core/activity-membership';
import {
  activityScopeGuard,
  ensureActivityRiskRow,
  guardLegacyActivityWrite,
  matchingActivity,
  planRemoveActivityPolicy,
  readActivityPolicyRegistry,
  unlinkedActivityGuard,
} from '@/core/activity-risk-policy';
import {
  assertActivityTypeUsable,
  readActivityTypesRegistry,
} from '@/core/activity-types';
import { db } from '@/core/db';
import {
  atomic,
  AtomicGuardError,
  guard,
  type AtomicStep,
} from '@/core/db/atomic';
import { engineForRewardKind } from '@/config/activity-engines';
import {
  rewardCampaign as campaigns,
  rewardClaim as claims,
  credit,
  rewardDailyUsage as usage,
  user,
} from '@/config/db/schema';
import { activityWeek } from '@/lib/activity-admin';
import {
  builtinActivityTypeId,
  builtinActivityTypeSlug,
} from '@/lib/activity-types';
import { getUuid } from '@/lib/hash';
import {
  rewardConfig,
  type Offer,
  type Reward,
  type RewardConfig,
  type Rewards,
  type RewardStatus,
} from '@/lib/rewards';

import {
  open,
  rewardClaimHasBudget,
  rewardClaimOpen,
  windowFor,
} from './policy';

type Campaign = typeof campaigns.$inferSelect;
type Actor = Rewards['identity'];
export async function identity(id?: string): Promise<Actor> {
  if (!id) return 'login';
  const [u] = await db()
    .select({ type: user.type, verified: user.emailVerified })
    .from(user)
    .where(eq(user.id, id));
  return u?.type !== 'user' ? 'guest' : u.verified ? 'eligible' : 'verify';
}
async function find(id: string): Promise<Campaign> {
  const [c] = await db().select().from(campaigns).where(eq(campaigns.id, id));
  if (!c) throw Error('missing');
  return c;
}
const parse = (c: Campaign) => rewardConfig.parse(JSON.parse(c.config));
async function daily(
  id: string
): Promise<typeof usage.$inferSelect | undefined> {
  const [d] = await db().select().from(usage).where(eq(usage.id, id));
  return d;
}
export async function create(
  config: RewardConfig,
  id = getUuid(),
  status: 'draft' | 'active' = 'draft',
  extra?: (q: any) => AtomicStep[]
) {
  const parsed = rewardConfig.parse(config);
  const typeGuard = await assertActivityTypeUsable(
    parsed.typeId,
    engineForRewardKind(parsed.kind)
  );
  await atomic((q) => [
    typeGuard,
    q.insert(campaigns).values({
      id,
      config: JSON.stringify(parsed),
      revision: 1,
      status,
      issued: 0,
    }),
    ...(extra?.(q) ?? []),
  ]);
  return id;
}
export async function change(
  id: string,
  revision: number,
  action: 'update' | 'publish' | 'pause' | 'end' | 'apply',
  input?: RewardConfig,
  extra?: (q: any) => AtomicStep[]
) {
  const row = await find(id),
    old = parse(row),
    now = Date.now();
  if (row.revision !== revision) throw Error('reward_conflict');
  if (
    row.status === 'ended' ||
    (row.status !== 'draft' && Date.parse(old.end) <= now)
  )
    throw Error('reward_closed');
  const editing = action === 'update' || action === 'apply';
  const c = editing ? rewardConfig.parse(input) : old;
  c.typeId ??= old.typeId;
  let status = row.status;
  if (action === 'publish') {
    if (!['draft', 'paused'].includes(status) || Date.parse(c.end) <= now)
      throw Error('reward_closed');
    status = 'active';
  } else if (action === 'pause') {
    if (status !== 'active') throw Error('reward_closed');
    status = 'paused';
  } else if (action === 'end') status = 'ended';
  else if (
    status !== 'draft' &&
    (c.kind !== old.kind ||
      c.offset !== old.offset ||
      c.start !== old.start ||
      Date.parse(c.end) <= now)
  )
    throw Error('reward_locked');
  if (action === 'apply') {
    if (c.end && Date.parse(c.end) <= now) throw Error('reward_closed');
    status = 'active';
  }
  const typeGuard = await assertActivityTypeUsable(
    c.typeId,
    engineForRewardKind(c.kind),
    old.typeId
  );
  const dailyId = id + ':' + windowFor(c, now).day;
  const target = eq(campaigns.id, id);
  await ensureActivityRiskRow();
  const legacyCheck =
    !extra &&
    (action === 'publish' || (action === 'update' && row.status === 'active'))
      ? await guardLegacyActivityWrite('reward:' + id)
      : undefined;
  await atomic((q) => [
    typeGuard,
    activityScopeGuard(sql`true`, 'reward_conflict'),
    activityScopeGuard(matchingActivity(campaigns, id), 'reward_conflict'),
    legacyCheck,
    ...(extra?.(q) ?? []),
    guard({
      table: campaigns,
      column: 'revision',
      where: target,
      require: eq(campaigns.revision, revision),
      message: 'reward_conflict',
    }),
    guard({
      table: campaigns,
      column: 'issued',
      where: target,
      require: lte(campaigns.issued, c.totalCap),
      message: 'reward_limit_below_used',
    }),
    guard({
      table: usage,
      column: 'issued',
      where: eq(usage.id, dailyId),
      require: lte(usage.issued, c.dailyCap),
      message: 'reward_limit_below_used',
    }),
    q
      .update(campaigns)
      .set({ revision: revision + 1, status, config: JSON.stringify(c) })
      .where(target),
  ]);
}
export async function removeDraft(id: string, revision: number) {
  const campaign = await find(id);
  if (campaign.revision !== revision)
    throw new AtomicGuardError('reward_conflict');
  if (campaign.status !== 'draft')
    throw new AtomicGuardError('reward_not_draft');
  const unlinked = await unlinkedActivityGuard(
    'reward:' + id,
    'reward_locked',
    'reward_conflict'
  );
  const removePolicy = await planRemoveActivityPolicy('reward:' + id);
  const target = eq(campaigns.id, id);
  const dailyRows = eq(usage.campaignId, id);
  await atomic((q) => [
    unlinked,
    ...removePolicy(q),
    activityScopeGuard(
      matchingActivity(campaigns, id),
      'reward_conflict',
      'data'
    ),
    guard({
      table: campaigns,
      column: 'revision',
      where: target,
      require: eq(campaigns.revision, revision),
      message: 'reward_conflict',
    }),
    guard({
      table: campaigns,
      column: 'status',
      where: target,
      require: eq(campaigns.status, 'draft'),
      message: 'reward_not_draft',
    }),
    guard({
      table: campaigns,
      column: 'issued',
      where: target,
      require: and(
        eq(campaigns.issued, 0),
        notExists(
          q
            .select({ present: sql`1` })
            .from(claims)
            .where(eq(claims.campaignId, id))
        )
      )!,
      message: 'reward_locked',
    }),
    guard({
      table: usage,
      column: 'issued',
      where: dailyRows,
      require: and(eq(usage.issued, 0), eq(usage.claims, 0))!,
      message: 'reward_locked',
    }),
    q.delete(usage).where(dailyRows),
    q.delete(campaigns).where(target),
  ]);
}
function claimKey(campaignId: string, userId: string, period: string) {
  return and(
    eq(claims.campaignId, campaignId),
    eq(claims.userId, userId),
    eq(claims.period, period)
  );
}
async function receipt(id: string, uid: string, period: string) {
  const [r] = await db()
    .select({ amount: claims.amount, expiresAt: claims.expiresAt })
    .from(claims)
    .where(claimKey(id, uid, period));
  return r as { amount: number; expiresAt: string | null } | undefined;
}
export async function list(uid?: string): Promise<Rewards> {
  const actor = await identity(uid),
    now = Date.now();
  const rows: Campaign[] = await db()
    .select()
    .from(campaigns)
    .where(eq(campaigns.status, 'active'));
  const campaignsWithConfig = rows
    .map((row) => ({ row, c: parse(row) }))
    .sort((a, b) => a.c.sort - b.c.sort);
  const { registry } = await readActivityPolicyRegistry();
  const member =
    actor === 'eligible' &&
    uid &&
    campaignsWithConfig.some(
      ({ row }) => registry.options?.['reward:' + row.id]?.memberOnly
    )
      ? await currentActivityMembership(uid)
      : undefined;
  const hasCustomTypes = campaignsWithConfig.some(
    ({ c }) =>
      c.typeId &&
      c.typeId !== builtinActivityTypeId(engineForRewardKind(c.kind))
  );
  const types = hasCustomTypes ? (await readActivityTypesRegistry()).items : [];
  const typesById = new Map(types.map((type) => [type.id, type]));
  const offers: Offer[] = [];
  let next = Infinity;
  for (const { row, c } of campaignsWithConfig) {
    if (!open(c, now)) continue;
    const { period, day, expiresAt, reset } = windowFor(c, now);
    const claimed =
      actor === 'eligible' && uid && (await receipt(row.id, uid, period));
    if (
      !claimed &&
      registry.options?.['reward:' + row.id]?.memberOnly &&
      !member
    )
      continue;
    const used = (await daily(row.id + ':' + day))?.issued ?? 0;
    const endAt = c.end ? Date.parse(c.end) : Infinity;
    const canReset = Date.parse(reset) < endAt;
    next = Math.min(next, Date.parse(reset), endAt);
    const { en, zh, descriptionEn, descriptionZh, image, amount, kind, end } =
      c;
    const state = claimed
      ? 'claimed'
      : row.issued + amount > c.totalCap
        ? 'empty'
        : used + amount > c.dailyCap
          ? canReset
            ? 'tomorrow'
            : 'empty'
          : 'available';
    const recentPeriods: { period: string }[] =
      kind === 'daily' && actor === 'eligible' && uid
        ? await db()
            .select({ period: claims.period })
            .from(claims)
            .where(
              and(
                eq(claims.campaignId, row.id),
                eq(claims.userId, uid),
                gte(
                  claims.period,
                  new Date(Date.parse(day) - 6 * 86400000)
                    .toISOString()
                    .slice(0, 10)
                ),
                lte(claims.period, day)
              )
            )
        : [];
    const engine = engineForRewardKind(kind);
    const type = c.typeId && typesById.get(c.typeId);
    offers.push({
      typeSlug:
        type && type.engine === engine
          ? type.slug
          : builtinActivityTypeSlug(engine),
      ...(kind === 'daily' && {
        stamps: { day, periods: recentPeriods.map((r) => r.period) },
      }),
      id: row.id,
      en,
      zh,
      descriptionEn,
      descriptionZh,
      image,
      amount: claimed ? claimed.amount : amount,
      kind,
      end,
      state,
      expiresAt: claimed ? claimed.expiresAt : expiresAt,
      reset:
        canReset && (kind === 'daily' || state === 'tomorrow') ? reset : null,
    });
  }
  return {
    identity: actor,
    offers,
    refreshAt: Number.isFinite(next) ? new Date(next).toISOString() : null,
  };
}

type Plan = (params: {
  amount: number;
  title: string;
  expiresAt: string | null;
  kind: RewardConfig['kind'];
  period: string;
}) => { creditId: string; step: (q: any) => AtomicStep };
export async function redeem(
  id: string,
  uid: string,
  plan: Plan,
  prepare?: () => Promise<(q: any) => AtomicStep[]>
) {
  if ((await identity(uid)) !== 'eligible') throw Error('forbidden');
  const row = await find(id),
    c = parse(row),
    now = Date.now();
  const { day, period, expiresAt } = windowFor(c, now);
  const prior = await receipt(id, uid, period);
  if (prior) return { ...prior, repeated: true };
  if (!rewardClaimOpen(c, row.status, now)) throw Error('closed');
  const key = id + ':' + day;
  if (
    !rewardClaimHasBudget(c, row.issued, 0) ||
    !rewardClaimHasBudget(c, row.issued, (await daily(key))?.issued ?? 0)
  ) {
    const winner = await receipt(id, uid, period);
    if (winner) return { ...winner, repeated: true };
    throw Error('limit');
  }
  const extra = await prepare?.();
  // An empty counter is harmless. Never delete counters while claims are possible.
  if (!(await daily(key))) {
    try {
      await db()
        .insert(usage)
        .values({ id: key, campaignId: id, day, issued: 0, claims: 0 });
    } catch (error) {
      if (!(await daily(key))) throw error;
    }
  }
  const amount = c.amount,
    title = c.en + ' / ' + c.zh;
  const grant = plan({ amount, title, expiresAt, period, kind: c.kind });
  const t = Date.now();
  if (!open(c, t) || windowFor(c, t).day !== day) throw Error('closed');
  try {
    await atomic((q) => [
      ...(extra?.(q) ?? []),
      guard({
        table: campaigns,
        column: 'revision',
        where: eq(campaigns.id, id),
        require: and(
          eq(campaigns.status, 'active'),
          eq(campaigns.revision, row.revision),
          lte(campaigns.issued, c.totalCap - amount)
        )!,
        message: 'closed',
      }),
      guard({
        table: usage,
        column: 'issued',
        where: eq(usage.id, key),
        require: lte(usage.issued, c.dailyCap - amount),
        message: 'limit',
      }),
      guard({
        table: user,
        column: 'type',
        where: eq(user.id, uid),
        require: and(eq(user.type, 'user'), eq(user.emailVerified, true))!,
        message: 'forbidden',
      }),
      q.insert(claims).values({
        id: getUuid(),
        campaignId: id,
        userId: uid,
        period,
        creditId: grant.creditId,
        claimedAt: new Date(now).toISOString(),
        expiresAt,
        amount,
        title,
      }),
      grant.step(q),
      q
        .update(campaigns)
        .set({ issued: sql`${campaigns.issued} + ${amount}` })
        .where(eq(campaigns.id, id)),
      q
        .update(usage)
        .set({
          issued: sql`${usage.issued} + ${amount}`,
          claims: sql`${usage.claims} + 1`,
        })
        .where(eq(usage.id, key)),
    ]);
  } catch (error) {
    const winner = await receipt(id, uid, period);
    if (winner) return { ...winner, repeated: true };
    throw error;
  }
  return { amount, expiresAt, repeated: false };
}
export async function history(uid?: string, campaignId?: string, page = 1) {
  return db()
    .select({
      id: claims.id,
      ...(!uid ? { userId: claims.userId } : {}),
      title: claims.title,
      amount: claims.amount,
      claimedAt: claims.claimedAt,
      expiresAt: claims.expiresAt,
      remaining: credit.remainingCredits,
    })
    .from(claims)
    .innerJoin(credit, eq(claims.creditId, credit.id))
    .where(
      and(
        uid ? eq(claims.userId, uid) : undefined,
        campaignId ? eq(claims.campaignId, campaignId) : undefined
      )
    )
    .orderBy(desc(claims.claimedAt), desc(claims.id))
    .limit(25)
    .offset((page - 1) * 25);
}
export async function dashboard() {
  const [rows, { registry }] = await Promise.all([
    db().select().from(campaigns) as Promise<Campaign[]>,
    readActivityPolicyRegistry(),
  ]);
  const now = Date.now(),
    result: Reward[] = [];
  for (const row of rows) {
    const c = parse(row);
    const today =
      (await daily(row.id + ':' + windowFor(c, now).day))?.issued ?? 0;
    const [stats] = await db()
      .select({
        people: countDistinct(claims.userId),
        claims: sql`count(*)`,
        left: sql`sum(${credit.remainingCredits})`,
        expired: sql`sum(case when ${claims.expiresAt} <= ${new Date(now).toISOString()} then ${credit.remainingCredits} else 0 end)`,
      })
      .from(claims)
      .innerJoin(credit, eq(claims.creditId, credit.id))
      .where(eq(claims.campaignId, row.id));
    const left = Number(stats.left),
      expired = Number(stats.expired);
    result.push({
      ...c,
      id: row.id,
      status: row.status as RewardStatus,
      revision: row.revision,
      memberOnly: registry.options?.['reward:' + row.id]?.memberOnly ?? false,
      issued: row.issued,
      today,
      people: Number(stats.people),
      claims: Number(stats.claims),
      spent: row.issued - left,
      expired,
      remaining: left - expired,
    });
  }
  const week = activityWeek(now);
  const { start: todayStart, end: todayEnd } = week[week.length - 1];
  const [today] = await db()
    .select({ people: countDistinct(claims.userId) })
    .from(claims)
    .where(
      and(gte(claims.claimedAt, todayStart), lt(claims.claimedAt, todayEnd))
    );
  const trend = await Promise.all(
    week.map(async ({ day, start, end }) => {
      const [value] = await db()
        .select({ credits: sql`sum(${claims.amount})` })
        .from(claims)
        .where(and(gte(claims.claimedAt, start), lt(claims.claimedAt, end)));
      return { day, credits: Number(value.credits ?? 0) };
    })
  );
  return {
    campaigns: result.sort((a, b) => a.sort - b.sort),
    todayPeople: Number(today.people),
    todayIssued: trend[trend.length - 1].credits,
    trend,
  };
}
