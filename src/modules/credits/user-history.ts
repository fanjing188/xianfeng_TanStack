import { and, count, desc, eq, isNull, like, or } from 'drizzle-orm';

import { db } from '@/core/db';
import { credit } from '@/config/db/schema';

const historyFields = {
  id: credit.id,
  userId: credit.userId,
  metadata: credit.metadata,
  orderNo: credit.orderNo,
  transactionNo: credit.transactionNo,
  transactionType: credit.transactionType,
  transactionScene: credit.transactionScene,
  credits: credit.credits,
  remainingCredits: credit.remainingCredits,
  description: credit.description,
  status: credit.status,
  expiresAt: credit.expiresAt,
  createdAt: credit.createdAt,
};

type HistoryRow = Pick<typeof credit.$inferSelect, keyof typeof historyFields>;

export async function listUserCreditHistory({
  userId,
  transactionType,
  search,
  limit,
  offset,
}: {
  userId: string;
  transactionType: string | null;
  search: string | null;
  limit: number;
  offset: number;
}) {
  const where = and(
    eq(credit.userId, userId),
    isNull(credit.deletedAt),
    transactionType ? eq(credit.transactionType, transactionType) : undefined,
    search
      ? or(
          like(credit.transactionNo, `%${search}%`),
          like(credit.description, `%${search}%`)
        )
      : undefined
  );
  const database = db();
  const [{ count: total }] = await database
    .select({ count: count() })
    .from(credit)
    .where(where);
  const rows: HistoryRow[] = await database
    .select(historyFields)
    .from(credit)
    .where(where)
    .orderBy(desc(credit.createdAt))
    .limit(limit)
    .offset(offset);
  return { rows, total };
}
