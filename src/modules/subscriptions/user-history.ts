import { and, count, desc, eq, like, or } from 'drizzle-orm';

import { db } from '@/core/db';
import { subscription } from '@/config/db/schema';

export async function listUserSubscriptions({
  userId,
  status,
  search,
  limit,
  offset,
}: {
  userId: string;
  status: string | null;
  search: string | null;
  limit: number;
  offset: number;
}) {
  const where = and(
    eq(subscription.userId, userId),
    status && status !== 'all' ? eq(subscription.status, status) : undefined,
    search
      ? or(
          like(subscription.subscriptionNo, `%${search}%`),
          like(subscription.planName, `%${search}%`),
          like(subscription.productName, `%${search}%`)
        )
      : undefined
  );
  const database = db();
  const [{ count: total }] = await database
    .select({ count: count() })
    .from(subscription)
    .where(where);
  const items: (typeof subscription.$inferSelect)[] = await database
    .select()
    .from(subscription)
    .where(where)
    .orderBy(desc(subscription.createdAt))
    .limit(limit)
    .offset(offset);
  return { items, total };
}
