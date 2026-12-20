import { and, eq, gte, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import { atomic, guard } from '@/core/db/atomic';
import { order, promotionBudget } from '@/config/db/schema';
import { packPoolPrefix, packReferencePrefix } from '@/lib/pack-promo';

export function readPackBonusHold(reference: string | null) {
  const match = /^pack-promo:([a-f0-9-]{36}):([1-9][0-9]{0,9})$/.exec(
    reference ?? ''
  );
  if (!match || Number(match[2]) > 2_147_483_647) return;
  return { poolId: packPoolPrefix + match[1], amount: Number(match[2]) };
}

export function packBonusOrderReference(id: string, amount: number) {
  return `${packReferencePrefix}${id}:${amount}`;
}

type Hold = NonNullable<ReturnType<typeof readPackBonusHold>>;

export function finishPackBonusHold(
  q: Parameters<Parameters<typeof atomic>[0]>[0],
  hold: Hold,
  paid: boolean,
  orderId: string
) {
  const { amount } = hold;
  const where = eq(promotionBudget.id, hold.poolId);
  return [
    guard({
      table: order,
      column: 'paymentProvider',
      where: eq(order.id, orderId),
      require: sql`exists (select 1 from ${promotionBudget} where ${where})`,
      message: 'bonus_hold_mismatch',
    }),
    guard({
      table: promotionBudget,
      column: 'held',
      where,
      require: gte(promotionBudget.held, amount),
      message: 'bonus_hold_mismatch',
    }),
    q
      .update(promotionBudget)
      .set({
        held: sql`${promotionBudget.held} - ${amount}`,
        ...(paid && { spent: sql`${promotionBudget.spent} + ${amount}` }),
      })
      .where(where),
  ];
}

export async function closePackBonusOrder(
  existing: { id: string; reference: string },
  paymentResult: string,
  extraCondition?: SQL
) {
  const hold = readPackBonusHold(existing.reference);
  if (!hold) throw new Error('Invalid pack bonus reference');
  const where = eq(order.id, existing.id);
  await atomic((q) => [
    guard({
      table: order,
      column: 'status',
      where,
      require: and(
        eq(order.reference, existing.reference),
        inArray(order.status, ['created', 'pending']),
        isNull(order.paidAt),
        isNull(order.deletedAt),
        extraCondition
      )!,
      message: 'Order already settled',
    }),
    q.update(order).set({ status: 'failed', paymentResult }).where(where),
    ...finishPackBonusHold(q, hold, false, existing.id),
  ]);
}
