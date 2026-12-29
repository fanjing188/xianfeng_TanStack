import { and, count, eq, max, sql, sum } from 'drizzle-orm';

import { db } from '@/core/db';
import { credit, guestIdentity, order, user } from '@/config/db/schema';
import { signupSource } from '@/modules/analytics/service';
import { getBalance } from '@/modules/credits/service';
import { getUserRoles } from '@/modules/rbac/service';
import { respData, respErr } from '@/lib/resp';

import { userRecordAccess } from '../operation-access';
import type { AdminHandlerContext } from '../types';

// User detail: profile + sign-up attribution + order/credit totals. The order
// and credit records themselves come from orders_list / credits_list (?userId=).
export async function GET({ params, actor }: AdminHandlerContext) {
  try {
    const { id } = params;
    const [profile] = await db()
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        type: user.type,
        userType: user.type,
        guestEmail: guestIdentity.email,
        emailVerified: user.emailVerified,
        image: user.image,
        createdAt: user.createdAt,
        source: signupSource(),
        utmSource: user.utmSource,
        utmMedium: user.utmMedium,
        utmCampaign: user.utmCampaign,
        utmTerm: user.utmTerm,
        utmContent: user.utmContent,
        referrer: user.referrer,
        ip: user.ip,
        country: user.country,
        locale: user.locale,
      })
      .from(user)
      .leftJoin(
        guestIdentity,
        and(eq(user.id, guestIdentity.id), eq(user.type, 'guest'))
      )
      .where(eq(user.id, id))
      .limit(1);
    if (!profile) return respErr('User not found', { status: 404 });

    const access = userRecordAccess(actor);
    // Use the settlement currency and amount, falling back for older orders.
    const paidCurrency = sql<string>`upper(coalesce(nullif(trim(${order.paymentCurrency}), ''), ${order.currency}))`;
    const [roles, balance, orderTotals, paidByCurrency, creditTotals] =
      await Promise.all([
        getUserRoles(id, { activeAt: new Date() }),
        access.credits ? getBalance(id) : undefined,
        access.orders
          ? db()
              .select({ total: count(), lastOrderAt: max(order.createdAt) })
              .from(order)
              .where(eq(order.userId, id))
          : [],
        access.orders
          ? db()
              .select({
                currency: paidCurrency,
                orders: count(),
                amount: sum(
                  sql`coalesce(${order.paymentAmount}, ${order.amount})`
                ),
              })
              .from(order)
              .where(and(eq(order.userId, id), eq(order.status, 'paid')))
              .groupBy(paidCurrency)
          : [],
        access.credits
          ? db()
              .select({
                transactionType: credit.transactionType,
                credits: sum(credit.credits),
              })
              .from(credit)
              .where(and(eq(credit.userId, id), eq(credit.status, 'active')))
              .groupBy(credit.transactionType)
          : [],
      ]);

    const creditSum = (type: string) =>
      Math.abs(
        Number(
          creditTotals.find(
            (r: (typeof creditTotals)[number]) => r.transactionType === type
          )?.credits ?? 0
        )
      );

    return respData({
      user: profile,
      roles,
      stats: {
        ...(access.credits && {
          creditBalance: balance,
          creditsGranted: creditSum('grant'),
          creditsConsumed: creditSum('consume'),
        }),
        ...(access.orders && {
          orderCount: orderTotals[0]?.total ?? 0,
          lastOrderAt: orderTotals[0]?.lastOrderAt ?? null,
          paidOrderCount: paidByCurrency.reduce(
            (n: number, r: (typeof paidByCurrency)[number]) => n + r.orders,
            0
          ),
          paidAmounts: paidByCurrency.map(
            (r: (typeof paidByCurrency)[number]) => ({
              currency: r.currency,
              amount: Number(r.amount ?? 0),
            })
          ),
        }),
      },
    });
  } catch (error: any) {
    return respErr(error.message || 'Internal error');
  }
}
