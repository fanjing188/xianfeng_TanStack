import { and, count, desc, eq, like, or } from 'drizzle-orm';

import { db } from '@/core/db';
import { order } from '@/config/db/schema';

const orderFields = {
  id: order.id,
  orderNo: order.orderNo,
  status: order.status,
  amount: order.amount,
  currency: order.currency,
  paymentProvider: order.paymentProvider,
  paymentType: order.paymentType,
  productName: order.productName,
  planName: order.planName,
  invoiceUrl: order.invoiceUrl,
  paidAt: order.paidAt,
  createdAt: order.createdAt,
  reference: order.reference,
};

type OrderRow = Pick<typeof order.$inferSelect, keyof typeof orderFields>;

export async function listUserOrders({
  userId,
  paymentType,
  status,
  search,
  limit,
  offset,
}: {
  userId: string;
  paymentType: string | null;
  status: string | null;
  search: string | null;
  limit: number;
  offset: number;
}) {
  const where = and(
    eq(order.userId, userId),
    paymentType ? eq(order.paymentType, paymentType) : undefined,
    status ? eq(order.status, status) : undefined,
    search
      ? or(
          like(order.orderNo, `%${search}%`),
          like(order.productName, `%${search}%`),
          like(order.planName, `%${search}%`)
        )
      : undefined
  );
  const database = db();
  const [{ count: total }] = await database
    .select({ count: count() })
    .from(order)
    .where(where);
  const rows: OrderRow[] = await database
    .select(orderFields)
    .from(order)
    .where(where)
    .orderBy(desc(order.createdAt))
    .limit(limit)
    .offset(offset);
  return { rows, total };
}
