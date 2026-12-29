import { capabilities } from '@/product/capabilities';
import { available, dayKey } from '@/server/guest/activity';
import { policy, trustedHeader } from '@/server/guest/shared';
import { hasTurnstileSecret } from '@/server/guest/turnstile';
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  like,
  lt,
  lte,
  ne,
  notExists,
  notLike,
  or,
  sql,
} from 'drizzle-orm';

import {
  activityScopeGuard,
  ensureActivityRiskRow,
  guardLegacyActivityWrite,
  matchingActivity,
  planRemoveActivityPolicy,
  unlinkedActivityGuard,
} from '@/core/activity-risk-policy';
import { assertActivityTypeUsable } from '@/core/activity-types';
import { getEmailProvider } from '@/core/auth';
import { db } from '@/core/db';
import {
  atomic,
  AtomicGuardError,
  guard,
  type AtomicStep,
} from '@/core/db/atomic';
import { row } from '@/core/guest-ledger';
import { visibleUserRun } from '@/core/tasks/visibility';
import {
  aiTask,
  guestIdentity,
  order,
  promotionBudget,
  promotionCampaign,
  promotionUsage,
  promotionReservation as res,
  riskEvent,
  riskRule,
  taskRun,
  user,
} from '@/config/db/schema';
import { getAllConfigs } from '@/modules/config/service';
import { activityWeek } from '@/lib/activity-admin';
import {
  campaignSchema,
  guestDraftRef,
  policySchema,
} from '@/lib/guest-policy';
import { respData, respErr } from '@/lib/resp';
import { readTaskEntry } from '@/lib/task-entry';

import { canOperate } from '../auth';
import type { AdminHandlerContext } from '../types';

async function dailyCampaignUsage(ids: string[], today: string) {
  const budgets = new Map<string, typeof promotionBudget.$inferSelect>();
  const usage = new Map<string, number>();
  // Keep each indexed lookup within the D1 binding limit.
  for (let offset = 0; offset < ids.length; offset += 90) {
    const batch = ids.slice(offset, offset + 90);
    const [budgetRows, usageRows]: [
      (typeof promotionBudget.$inferSelect)[],
      (typeof promotionUsage.$inferSelect)[],
    ] = await Promise.all([
      db()
        .select()
        .from(promotionBudget)
        .where(
          inArray(
            promotionBudget.id,
            batch.map((id) => `${id}:${today}`)
          )
        ),
      db()
        .select()
        .from(promotionUsage)
        .where(
          inArray(
            promotionUsage.id,
            batch.map((id) => `${id}:day:${today}`)
          )
        ),
    ]);
    for (const row of budgetRows) budgets.set(row.id, row);
    for (const row of usageRows) usage.set(row.id, row.used);
  }
  return { budgets, usage };
}

export async function GET() {
  const cfg = await policy();
  const trend = await Promise.all(
    activityWeek().map(async ({ day, start, end }) => {
      const [stats] = await db()
        .select({
          attempts: count(),
          success: count(sql`case when ${res.state} = 'success' then 1 end`),
          spent: sql`sum(case when ${res.state} in ('success','failed') then ${res.cost} else 0 end)`,
        })
        .from(res)
        .where(
          and(
            ne(res.campaign, 'paid'),
            gte(res.created, start),
            lt(res.created, end)
          )
        );
      return {
        day,
        attempts: Number(stats.attempts),
        success: Number(stats.success),
        spent: Number(stats.spent ?? 0),
      };
    })
  );
  const today = dayKey(cfg.zone);
  const campaigns = await available();
  const budgets = await db()
    .select()
    .from(promotionBudget)
    .where(
      or(
        eq(promotionBudget.id, 'site'),
        inArray(
          promotionBudget.id,
          db().select({ id: promotionCampaign.id }).from(promotionCampaign)
        )
      )
    );
  const [daily, campaignAttempts] = await Promise.all([
    dailyCampaignUsage(
      campaigns.map(({ id }) => id),
      today
    ),
    db()
      .select({
        campaign: res.campaign,
        total: count(),
        success: count(sql`case when ${res.state} = 'success' then 1 end`),
        occupied: count(
          sql`case when ${res.state} in ('held', 'success') then 1 end`
        ),
      })
      .from(res)
      .where(ne(res.campaign, 'paid'))
      .groupBy(res.campaign),
  ]);
  const attemptsByCampaign = new Map<
    string,
    { total: number; success: number; occupied: number }
  >(
    campaignAttempts.map(
      (row: {
        campaign: string;
        total: number;
        success: number;
        occupied: number;
      }) => [row.campaign, row]
    )
  );
  const campaignStats = Object.fromEntries(
    campaigns.map(({ id }) => {
      const budget = daily.budgets.get(`${id}:${today}`);
      const counts = attemptsByCampaign.get(id);
      return [
        id,
        {
          daySpent: budget?.spent ?? 0,
          dayHeld: budget?.held ?? 0,
          dayCount: daily.usage.get(`${id}:day:${today}`) ?? 0,
          totalAttempts: counts?.total ?? 0,
          successAttempts: counts?.success ?? 0,
          occupied: counts?.occupied ?? 0,
        },
      ];
    })
  );
  const events = await db()
    .select()
    .from(riskEvent)
    .where(notLike(riskEvent.reason, 'v5|%'))
    .orderBy(desc(riskEvent.created))
    .limit(50);
  const visitors = await db()
    .select({
      id: user.id,
      created: user.createdAt,
      verified: guestIdentity.created,
      email: guestIdentity.email,
      purchases: sql<number>`(select count(*) from ${order} where ${order.userId}=${user.id} and ${order.status}='paid')`,
    })
    .from(user)
    .leftJoin(guestIdentity, eq(user.id, guestIdentity.id))
    .where(eq(user.type, 'guest'))
    .orderBy(desc(user.createdAt))
    .limit(50);
  const [total] = await db()
    .select({ value: count() })
    .from(user)
    .where(eq(user.type, 'guest'));
  const trial = db()
    .selectDistinct({ owner: res.owner })
    .from(res)
    .where(ne(res.campaign, 'paid'));
  const [participants] = await db()
    .select({ value: countDistinct(res.owner) })
    .from(res)
    .where(ne(res.campaign, 'paid'));
  const [paid] = await db()
    .select({ value: countDistinct(order.userId) })
    .from(order)
    .where(and(eq(order.status, 'paid'), inArray(order.userId, trial)));
  const [paidVisitors] = await db()
    .select({ value: countDistinct(order.userId) })
    .from(order)
    .innerJoin(user, eq(user.id, order.userId))
    .where(and(eq(order.status, 'paid'), eq(user.type, 'guest')));
  type Recent = {
    reservation: typeof res.$inferSelect;
    parameters: string | null;
    model: string | null;
    taskStatus: string | null;
    guestEmail: string | null;
  };
  const recent = await db()
    .select({
      reservation: res,
      parameters: taskRun.parameters,
      model: aiTask.model,
      taskStatus: aiTask.status,
      guestEmail: guestIdentity.email,
    })
    .from(res)
    .leftJoin(user, eq(res.owner, user.id))
    .leftJoin(
      taskRun,
      and(
        eq(res.id, taskRun.id),
        eq(res.owner, taskRun.userId),
        eq(taskRun.category, 'ai'),
        visibleUserRun()
      )
    )
    .leftJoin(
      aiTask,
      and(
        eq(taskRun.id, aiTask.id),
        eq(taskRun.userId, aiTask.userId),
        isNull(aiTask.deletedAt)
      )
    )
    .leftJoin(guestIdentity, eq(res.owner, guestIdentity.id))
    .orderBy(desc(res.created))
    .limit(50);
  const attempts = recent.map(
    ({ reservation: r, parameters, model, taskStatus, guestEmail }: Recent) => {
      const keys = JSON.parse(r.data)
        .counters.map(
          ([key]: [string]) => key.match(/(?:ip|device):[a-f0-9-]+$/)?.[0]
        )
        .filter(Boolean);
      return {
        id: r.id,
        owner: r.owner,
        state: r.state,
        created: r.created,
        cost: r.cost,
        campaign: r.campaign,
        keys,
        tool: readTaskEntry(parameters)?.tool ?? null,
        model,
        taskStatus,
        guestEmail,
        isPaid: r.campaign === 'paid',
      };
    }
  );
  const rules = await db().select().from(riskRule);
  return respData(
    {
      cfg,
      ready: {
        network: !!trustedHeader(),
        verification: !!cfg.siteKey.trim() && hasTurnstileSecret(),
        turnstileSecret: hasTurnstileSecret(),
        email:
          capabilities.billing && !!getEmailProvider(await getAllConfigs()),
      },
      trend,
      campaigns,
      budgets,
      today,
      campaignStats,
      events,
      visitors,
      attempts,
      blocks: rules.filter(
        (r: typeof riskRule.$inferSelect) =>
          r.id.includes(':') && Date.parse(r.data) > Date.now()
      ),
      total: total.value,
      participants: participants.value,
      paid: paid.value,
      paidVisitors: paidVisitors.value,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
async function save(
  t: typeof riskRule | typeof promotionCampaign,
  id: string,
  revision: number,
  data: string,
  enableRecovery = false,
  checks: ReturnType<typeof guard>[] = [],
  typeGuard?: ReturnType<typeof guard>,
  extra?: (q: any) => AtomicStep[]
) {
  const where = eq(t.id, id);
  const old = await row(t, id);
  if (!old && revision !== 0) throw Error('conflict');
  const existingCampaign = t === promotionCampaign && !!old;
  if (existingCampaign) await ensureActivityRiskRow();
  const activate = enableRecovery && !(await row(riskRule, 'recovery'));
  await atomic((q) => [
    typeGuard,
    activate &&
      q.insert(riskRule).values({ id: 'recovery', revision: 1, data: 'true' }),
    ...(old
      ? [
          existingCampaign && activityScopeGuard(sql`true`, 'conflict'),
          existingCampaign &&
            activityScopeGuard(
              matchingActivity(promotionCampaign, id),
              'conflict'
            ),
          guard({
            table: t,
            column: 'revision',
            where,
            require: eq(t.revision, revision),
            message: 'conflict',
          }),
          ...checks,
          ...(extra?.(q) ?? []),
          q
            .update(t)
            .set({ revision: revision + 1, data })
            .where(where),
        ]
      : [
          ...checks,
          q.insert(t).values({ id, revision: 1, data }),
          ...(extra?.(q) ?? []),
        ]),
  ]);
  return respData({ ok: true });
}
export async function configure({ request }: AdminHandlerContext) {
  const { revision, ...input } = await request.json();
  const c = policySchema.parse(input);
  // An emergency pause must work even when a required service is down.
  if (c.paused) {
    const { revision: current, ...before } = await policy();
    if (
      !before.paused &&
      current === revision &&
      JSON.stringify({ ...before, paused: true }) === JSON.stringify(c)
    )
      return save(riskRule, 'site', revision, JSON.stringify(c));
  }
  if ((c.purchase || c.submit) && !trustedHeader())
    return respErr('请先配置可信代理的 GUEST_IP_HEADER');
  if (
    c.purchase &&
    (!capabilities.billing || !getEmailProvider(await getAllConfigs()))
  )
    return respErr('请先启用支付并配置邮件服务');
  if (c.challenge !== 'off' && (!c.siteKey.trim() || !hasTurnstileSecret()))
    return respErr('请配置 Turnstile 站点密钥和服务端密钥');
  const budgetCheck = guard({
    table: promotionBudget,
    where: eq(promotionBudget.id, 'site'),
    column: 'held',
    require: sql`${promotionBudget.held} + ${promotionBudget.spent} <= ${c.budget}`,
    message: 'activity_limit_below_used',
  });
  try {
    return await save(
      riskRule,
      'site',
      revision,
      JSON.stringify(c),
      c.purchase,
      [budgetCheck]
    );
  } catch (error) {
    if (
      error instanceof AtomicGuardError ||
      (error instanceof Error && error.message === 'conflict')
    )
      return respErr(error.message, { status: 409 });
    throw error;
  }
}
export async function campaign(ctx: AdminHandlerContext) {
  const input = await ctx.request.json();
  if (
    input.status === 'active' &&
    !canOperate(ctx.actor, 'admin.promotions.publish')
  )
    return respErr('Forbidden', { status: 403 });
  return saveGuestCampaign(input);
}

export async function saveGuestCampaign(
  {
    id,
    revision,
    ...input
  }: import('@/lib/guest-policy').CampaignConfig & {
    id: string;
    revision: number;
  },
  extra?: (q: any) => AtomicStep[]
) {
  const c = campaignSchema.parse(input);
  const old = await row(promotionCampaign, id);
  if ((old?.revision ?? 0) !== revision)
    return respErr('conflict', { status: 409 });
  const now = Date.now();
  const checks: ReturnType<typeof guard>[] = [];
  if (c.status === 'active' && Date.parse(c.end) <= now)
    return respErr('活动已过期，请调整草稿时间或复制活动', { status: 409 });
  const before = old && campaignSchema.parse(JSON.parse(old.data));
  if (before) {
    c.typeId ??= before.typeId;
    if (
      before.status === 'ended' ||
      (before.status !== 'draft' &&
        (Date.parse(before.end) <= now ||
          before.start !== c.start ||
          c.daily !== before.daily ||
          (before.totalCount === undefined) !== (c.totalCount === undefined) ||
          c.status === 'draft'))
    )
      return respErr('已结束或周期不可修改，请复制活动');
    const checkBudget = (key: string, cap: number) =>
      guard({
        table: promotionBudget,
        column: 'held',
        where: eq(promotionBudget.id, key),
        require: sql`${promotionBudget.held}+${promotionBudget.spent}<=${cap}`,
        message: 'activity_limit_below_used',
      });
    const checkCount = (key: string, cap: number) =>
      guard({
        table: promotionUsage,
        column: 'used',
        where: eq(promotionUsage.id, key),
        require: lte(promotionUsage.used, cap),
        message: 'activity_limit_below_used',
      });
    const day = dayKey((await policy()).zone);
    if (c.budget < before.budget) checks.push(checkBudget(id, c.budget));
    if (c.dayBudget < before.dayBudget)
      checks.push(checkBudget(`${id}:${day}`, c.dayBudget));
    if (c.dayCount < before.dayCount)
      checks.push(checkCount(`${id}:day:${day}`, c.dayCount));
    if (
      c.totalCount !== undefined &&
      before.totalCount !== undefined &&
      c.totalCount < before.totalCount
    )
      checks.push(checkCount(`${id}:total`, c.totalCount));
  }
  try {
    if (!extra && old && c.status === 'active')
      checks.push(await guardLegacyActivityWrite('guest:' + id));
    const typeGuard = await assertActivityTypeUsable(
      c.typeId,
      'guest_trial',
      before?.typeId
    );
    return await save(
      promotionCampaign,
      id,
      revision,
      JSON.stringify(c),
      false,
      checks,
      typeGuard,
      extra
    );
  } catch (error) {
    if (error instanceof AtomicGuardError)
      return respErr(error.message, { status: 409 });
    if (
      (error instanceof Error && error.message === 'conflict') ||
      (revision === 0 && (await row(promotionCampaign, id)))
    )
      return respErr('conflict', { status: 409 });
    throw error;
  }
}

export async function removeCampaign({ request }: AdminHandlerContext) {
  const { id, revision } = guestDraftRef.parse(
    Object.fromEntries(new URL(request.url).searchParams)
  );
  const old = await row(promotionCampaign, id);
  if (!old || old.revision !== revision)
    return respErr('guest_campaign_conflict', { status: 409 });
  if (campaignSchema.parse(JSON.parse(old.data)).status !== 'draft')
    return respErr('guest_campaign_not_draft', { status: 409 });
  const target = eq(promotionCampaign.id, id);
  const pools = or(
    eq(promotionBudget.id, id),
    like(promotionBudget.id, id + ':%')
  );
  try {
    const unlinked = await unlinkedActivityGuard(
      'guest:' + id,
      'guest_campaign_risk_linked',
      'guest_campaign_conflict'
    );
    const removePolicy = await planRemoveActivityPolicy('guest:' + id);
    await atomic((q) => [
      unlinked,
      ...removePolicy(q),
      activityScopeGuard(
        matchingActivity(promotionCampaign, id),
        'guest_campaign_conflict',
        'data'
      ),
      guard({
        table: promotionCampaign,
        column: 'revision',
        where: target,
        require: eq(promotionCampaign.revision, revision),
        message: 'guest_campaign_conflict',
      }),
      guard({
        table: promotionCampaign,
        column: 'data',
        where: target,
        require: and(
          eq(promotionCampaign.data, old.data),
          notExists(
            q
              .select({ present: sql`1` })
              .from(res)
              .where(eq(res.campaign, id))
          )
        )!,
        message: 'guest_campaign_in_use',
      }),
      guard({
        table: promotionBudget,
        column: 'held',
        where: pools,
        require: and(
          eq(promotionBudget.held, 0),
          eq(promotionBudget.spent, 0)
        )!,
        message: 'guest_campaign_in_use',
      }),
      q.delete(promotionCampaign).where(target),
    ]);
    return respData({ id });
  } catch (error) {
    if (error instanceof AtomicGuardError)
      return respErr(error.message, { status: 409 });
    throw error;
  }
}

export async function restrict({ request }: AdminHandlerContext) {
  const { id, hours } = await request.json();
  const r = await row(riskRule, id);
  return save(
    riskRule,
    id,
    r?.revision ?? 0,
    new Date(Date.now() + hours * 3600000).toISOString()
  );
}
