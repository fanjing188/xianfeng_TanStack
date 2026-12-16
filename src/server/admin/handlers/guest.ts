import { capabilities } from '@/product/capabilities';
import { available } from '@/server/guest/activity';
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
  guestIdentity,
  order,
  promotionBudget,
  promotionCampaign,
  promotionReservation as res,
  riskEvent,
  riskRule,
  user,
} from '@/config/db/schema';
import { getAllConfigs } from '@/modules/config/service';
import { campaignSchema, policySchema } from '@/lib/guest-policy';
import { respData, respErr } from '@/lib/resp';

import type { AdminHandlerContext } from '../types';

export async function GET() {
  const cfg = await policy();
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
  const recent = await db()
    .select()
    .from(res)
    .orderBy(desc(res.created))
    .limit(50);
  const attempts = recent.map((r: typeof res.$inferSelect) => {
    const keys = JSON.parse(r.data)
      .counters.map(
        ([key]: [string]) => key.match(/(?:ip|device):[a-f0-9-]+$/)?.[0]
      )
      .filter(Boolean);
    return {
      owner: r.owner,
      state: r.state,
      created: r.created,
      cost: r.cost,
      campaign: r.campaign,
      keys,
    };
  });
  const rules = await db().select().from(riskRule);
  return respData(
    {
      cfg,
      campaigns,
      budgets,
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
