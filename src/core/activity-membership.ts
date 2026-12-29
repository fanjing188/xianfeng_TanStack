import { and, eq, gt, inArray, isNull, lte } from 'drizzle-orm';

import { subscription } from '@/config/db/schema';

import { db } from './db';
import { guard } from './db/atomic';

function paidPeriod(userId: string, clock: Date) {
  return and(
    eq(subscription.userId, userId),
    isNull(subscription.deletedAt),
    inArray(subscription.status, ['active', 'pending_cancel']),
    gt(subscription.amount, 0),
    lte(subscription.currentPeriodStart, clock),
    gt(subscription.currentPeriodEnd, clock)
  )!;
}

export async function currentActivityMembership(userId: string) {
  const [result] = await db()
    .select({ id: subscription.id })
    .from(subscription)
    .where(paidPeriod(userId, new Date()))
    .limit(1);
  return result?.id as string | undefined;
}

export function activityMembershipGuard(userId: string, id: string) {
  return guard({
    table: subscription,
    where: eq(subscription.id, id),
    column: 'id',
    require: paidPeriod(userId, new Date()),
    message: 'forbidden',
  });
}
