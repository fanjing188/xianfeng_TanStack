import { eq, lte, sql } from 'drizzle-orm';

import {
  promotionBudget as budget,
  promotionReservation as reservation,
  promotionUsage as usage,
} from '@/config/db/schema';

import { db } from './db';
import { atomic, guard, type AtomicStep } from './db/atomic';

export type Limits = {
  counters: [string, number][];
  budgets: [string, number][];
  slot: string;
  review: number;
};
export async function row(t: any, id: string) {
  const [value] = await db().select().from(t).where(eq(t.id, id)).limit(1);
  return value;
}
// Counter rows are never deleted while there can be active claims. A lost
// insert race is harmless only if the winner's row is visible.
export async function ensureCounter(id: string, money = false) {
  const t = money ? budget : usage;
  if (await row(t, id)) return;
  try {
    await db()
      .insert(t)
      .values(money ? { id, spent: 0, held: 0 } : { id, used: 0 });
  } catch (e) {
    if (!(await row(t, id))) throw e;
  }
}
export function take(q: any, id: string, max: number) {
  const where = eq(usage.id, id);
  return [
    guard({
      table: usage,
      column: 'used',
      where,
      require: lte(usage.used, max - 1),
      message: 'limit_reached',
    }),
    q
      .update(usage)
      .set({ used: sql`${usage.used}+1` })
      .where(where),
  ];
}
export async function throttle(id: string, max: number, ms: number) {
  const key = 'rate:' + Math.floor(Date.now() / ms) + ':' + id;
  await ensureCounter(key);
  await atomic((q) => take(q, key, max));
}
export async function reserve(
  id: string,
  owner: string,
  campaign: string,
  cost: number,
  limits: Limits,
  checks: ReturnType<typeof guard>[] = [],
  charge?: (q: any) => AtomicStep[]
) {
  if (
    !Number.isSafeInteger(cost) ||
    cost < 0 ||
    cost > 1e9 ||
    !Number.isSafeInteger(limits.review) ||
    limits.review < 0 ||
    limits.review > cost
  )
    throw Error('invalid_cost');
  for (const [k] of limits.counters) await ensureCounter(k);
  for (const [k] of limits.budgets) await ensureCounter(k, true);
  await atomic((q) => [
    ...checks,
    ...limits.counters.flatMap(([k, max]) => take(q, k, max)),
    ...limits.budgets.flatMap(([k, max]) => {
      const where = eq(budget.id, k);
      return [
        guard({
          table: budget,
          column: 'held',
          where,
          require: sql`${budget.held}+${budget.spent}<=${max - cost}`,
          message: 'budget_reached',
        }),
        q
          .update(budget)
          .set({ held: sql`${budget.held}+${cost}` })
          .where(where),
      ];
    }),
    ...(charge?.(q) ?? []),
    q.insert(reservation).values({
      id,
      owner,
      campaign,
      cost,
      state: 'held',
      created: new Date().toISOString(),
      data: JSON.stringify(limits),
    }),
  ]);
}
// Paid tasks use credits. Their provider invoice never spends a trial budget.
export function campaignCost(
  r: typeof reservation.$inferSelect,
  actual?: number
) {
  if (r.campaign === 'paid') return 0;
  const spent = actual === undefined ? r.cost : actual;
  return Number.isSafeInteger(spent) && spent >= 0 && spent <= r.cost
    ? spent
    : null;
}
// Run in the same atomic write as the terminal task transition. Unknown
// supplier outcomes never enter this path. Without an invoice keep the cap.
export async function settlement(
  id: string,
  success: boolean,
  actual?: number
) {
  const r = await row(reservation, id);
  if (!r || r.state !== 'held') return () => [];
  const limits: Limits = JSON.parse(r.data);
  const spent = campaignCost(r, actual);
  if (spent === null) throw Error('invalid_cost');
  const where = eq(reservation.id, id);
  return (q: any) => [
    guard({
      table: reservation,
      column: 'state',
      where,
      require: eq(reservation.state, 'held'),
      message: 'already_settled',
    }),
    q
      .update(reservation)
      .set({ state: success ? 'success' : 'failed', cost: spent })
      .where(where),
    ...limits.counters
      .filter(([k]) => !success || k === limits.slot)
      .map(([k]) =>
        q
          .update(usage)
          .set({ used: sql`${usage.used}-1` })
          .where(eq(usage.id, k))
      ),
    ...limits.budgets.map(([k]) =>
      q
        .update(budget)
        .set({
          held: sql`${budget.held}-${r.cost}`,
          spent: sql`${budget.spent}+${spent}`,
        })
        .where(eq(budget.id, k))
    ),
  ];
}
