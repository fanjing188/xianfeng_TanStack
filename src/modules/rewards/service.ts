import { and, countDistinct, desc, eq, gte, lte, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  rewardCampaign as campaigns,
  rewardClaim as claims,
  credit,
  rewardDailyUsage as usage,
  user,
} from '@/config/db/schema';
import { getUuid } from '@/lib/hash';
import {
  rewardConfig,
  type Offer,
  type Reward,
  type RewardConfig,
  type Rewards,
  type RewardStatus,
} from '@/lib/rewards';

import { open, windowFor } from './policy';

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
export async function create(config: RewardConfig) {
  const id = getUuid();
  await db()
    .insert(campaigns)
    .values({
      id,
      config: JSON.stringify(rewardConfig.parse(config)),
      revision: 1,
      status: 'draft',
      issued: 0,
    });
  return id;
}
export async function change(
  id: string,
  revision: number,
  action: 'update' | 'publish' | 'pause' | 'end',
  input?: RewardConfig
) {
  const row = await find(id),
    old = parse(row),
    now = Date.now();
  if (
    row.revision !== revision ||
    row.status === 'ended' ||
    (row.status !== 'draft' && Date.parse(old.end) <= now)
  )
    throw Error('closed');
  const c = action === 'update' ? rewardConfig.parse(input) : old;
  let status = row.status;
  if (action === 'publish') {
    if (!['draft', 'paused'].includes(status) || Date.parse(c.end) <= now)
      throw Error('closed');
    status = 'active';
  } else if (action === 'pause') {
    if (status !== 'active') throw Error('closed');
    status = 'paused';
  } else if (action === 'end') status = 'ended';
  else if (
    status !== 'draft' &&
    (c.kind !== old.kind ||
      c.offset !== old.offset ||
      c.start !== old.start ||
      Date.parse(c.end) <= now)
  )
    throw Error('locked');
  const dailyId = id + ':' + windowFor(c, now).day;
  await atomic((q) => [
    guard({
      table: campaigns,
      column: 'revision',
      where: eq(campaigns.id, id),
      require: and(
        eq(campaigns.revision, revision),
        lte(campaigns.issued, c.totalCap)
      )!,
      message: 'conflict',
    }),
    guard({
      table: usage,
      column: 'issued',
      where: eq(usage.id, dailyId),
      require: lte(usage.issued, c.dailyCap),
      message: 'limit',
    }),
    q
      .update(campaigns)
      .set({ revision: revision + 1, status, config: JSON.stringify(c) })
      .where(eq(campaigns.id, id)),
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
  const offers: Offer[] = [];
  let next = Infinity;
  for (const { row, c } of rows
    .map((row) => ({ row, c: parse(row) }))
    .sort((a, b) => a.c.sort - b.c.sort)) {
    if (Date.parse(c.start) > now) next = Math.min(next, Date.parse(c.start));
    if (!open(c, now)) continue;
    const { period, day, expiresAt, reset } = windowFor(c, now);
    const claimed =
      actor === 'eligible' && uid && (await receipt(row.id, uid, period));
    const used = (await daily(row.id + ':' + day))?.issued ?? 0;
    const canReset = Date.parse(reset) < Date.parse(c.end);
    next = Math.min(next, Date.parse(reset), Date.parse(c.end));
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
    offers.push({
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
export async function redeem(id: string, uid: string, plan: Plan) {
  if ((await identity(uid)) !== 'eligible') throw Error('forbidden');
  const row = await find(id),
    c = parse(row),
    now = Date.now();
  const { day, period, expiresAt } = windowFor(c, now);
  const prior = await receipt(id, uid, period);
  if (prior) return { ...prior, repeated: true };
  if (row.status !== 'active' || !open(c, now)) throw Error('closed');
  const key = id + ':' + day;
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
  const rows: Campaign[] = await db().select().from(campaigns);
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
      issued: row.issued,
      today,
      people: Number(stats.people),
      claims: Number(stats.claims),
      spent: row.issued - left,
      expired,
      remaining: left - expired,
    });
  }
  const todayStart = new Date(
    Math.floor((now + 28800000) / 86400000) * 86400000 - 28800000
  ).toISOString();
  const [today] = await db()
    .select({
      people: countDistinct(claims.userId),
      issued: sql`sum(${claims.amount})`,
    })
    .from(claims)
    .where(gte(claims.claimedAt, todayStart));
  return {
    campaigns: result.sort((a, b) => a.sort - b.sort),
    todayPeople: Number(today.people),
    todayIssued: Number(today.issued),
  };
}
