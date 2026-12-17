import { capabilities } from '@/product/capabilities';
import { available, dayKey } from '@/server/guest/activity';
import { policy, trustedHeader } from '@/server/guest/shared';
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  inArray,
  ne,
  or,
  sql,
} from 'drizzle-orm';

import { getEmailProvider } from '@/core/auth';
import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { row } from '@/core/guest-ledger';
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
  user,
} from '@/config/db/schema';
import { getAllConfigs } from '@/modules/config/service';
import { campaignSchema, policySchema } from '@/lib/guest-policy';
import { respData, respErr } from '@/lib/resp';

import type { AdminHandlerContext } from '../types';

function taskTool(options: string | null): string | null {
  if (!options) return null;
  try {
    const tool: unknown = JSON.parse(options)?.tool;
    return typeof tool === 'string' && /^[a-z0-9_-]{1,96}$/i.test(tool)
      ? tool
      : null;
  } catch {
    return null;
  }
}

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
      })
      .from(res)
      .where(ne(res.campaign, 'paid'))
      .groupBy(res.campaign),
  ]);
  const attemptsByCampaign = new Map<
    string,
    { total: number; success: number }
  >(
    campaignAttempts.map(
      (row: { campaign: string; total: number; success: number }) => [
        row.campaign,
        row,
      ]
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
        },
      ];
    })
  );
  const events = await db()
    .select()
    .from(riskEvent)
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
    options: string | null;
    model: string | null;
    taskStatus: string | null;
    guestEmail: string | null;
  };
  const recent = await db()
    .select({
      reservation: res,
      options: aiTask.options,
      model: aiTask.model,
      taskStatus: aiTask.status,
      guestEmail: guestIdentity.email,
    })
    .from(res)
    .leftJoin(aiTask, eq(res.id, aiTask.id))
    .leftJoin(guestIdentity, eq(res.owner, guestIdentity.id))
    .orderBy(desc(res.created))
    .limit(50);
  const attempts = recent.map(
    ({ reservation: r, options, model, taskStatus, guestEmail }: Recent) => {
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
        tool: taskTool(options),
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
  enableRecovery = false
) {
  const where = eq(t.id, id);
  const old = await row(t, id);
  if (!old && revision !== 0) throw Error('conflict');
  const activate = enableRecovery && !(await row(riskRule, 'recovery'));
  await atomic((q) => [
    activate &&
      q.insert(riskRule).values({ id: 'recovery', revision: 1, data: 'true' }),
    ...(old
      ? [
          guard({
            table: t,
            column: 'revision',
            where,
            require: eq(t.revision, revision),
            message: 'conflict',
          }),
          q
            .update(t)
            .set({ revision: revision + 1, data })
            .where(where),
        ]
      : [q.insert(t).values({ id, revision: 1, data })]),
  ]);
  return respData({ ok: true });
}
export async function configure({ request }: AdminHandlerContext) {
  const { revision, ...input } = await request.json();
  const c = policySchema.parse(input);
  if (
    c.purchase &&
    (!capabilities.billing || !getEmailProvider(await getAllConfigs()))
  )
    return respErr('请先启用支付并配置邮件服务');
  if (
    c.challenge !== 'off' &&
    (!c.siteKey.trim() || !process.env.TURNSTILE_SECRET_KEY)
  )
    return respErr('请配置 Turnstile 站点密钥和服务端密钥');
  if ((c.purchase || c.submit) && !trustedHeader())
    return respErr('请先配置可信代理的 GUEST_IP_HEADER');
  return save(riskRule, 'site', revision, JSON.stringify(c), c.purchase);
}
export async function campaign({ request }: AdminHandlerContext) {
  const { id, revision, ...input } = await request.json();
  const c = campaignSchema.parse(input);
  const old = await row(promotionCampaign, id);
  if (old) {
    const before = campaignSchema.parse(JSON.parse(old.data));
    if (
      before.status === 'ended' ||
      (before.status !== 'draft' &&
        (c.daily !== before.daily || c.status === 'draft'))
    )
      return respErr('已结束或周期不可修改，请复制活动');
  }
  return save(promotionCampaign, id, revision, JSON.stringify(c));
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
