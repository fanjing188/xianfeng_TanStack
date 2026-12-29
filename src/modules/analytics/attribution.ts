import {
  and,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';

import { db } from '@/core/db';
import { envConfigs } from '@/config';
import { order, user } from '@/config/db/schema';
import {
  PAYMENT_ATTRIBUTION_KEY,
  PAYMENT_SETTLED_STATUSES,
  paymentCheckoutEvidence,
  summarizePaymentAttribution,
  type PaymentAttributionOrder,
  type PaymentAttributionReport,
} from '@/lib/payment-attribution';
import {
  growthBucket,
  growthWindow,
  type DailyPaymentsReport,
  type GrowthGranularity,
  type GrowthRange,
} from '@/lib/traffic-growth';
import {
  utcDayStart,
  type RollingRange,
  type TrafficRange,
} from '@/lib/traffic-types';

const rangeDays: Record<RollingRange, number> = {
  '24h': 1,
  '7d': 7,
  '30d': 30,
};
const dayMs = 86_400_000;

const eligibleOrders = and(
  isNull(order.deletedAt),
  or(isNull(user.id), ne(user.type, 'api')),
  inArray(order.status, PAYMENT_SETTLED_STATUSES)
);
const paidWithin = (from: Date, to: Date) =>
  and(gte(order.paidAt, from), lt(order.paidAt, to));
// Waffo checkout context records known test orders. Other blobs only matter
// if they could contain landing evidence. Checkout context stays server-side.
const checkoutInfo = sql<
  string | null
>`case when ${order.paymentProvider} = 'waffo'
  or ${order.checkoutInfo} like ${`%"${PAYMENT_ATTRIBUTION_KEY}":%`}
  then ${order.checkoutInfo} else null end`;

/** One read keeps gross and refund activity on a single DB snapshot. */
export function selectPaymentAttributionOrders(
  connection: Pick<ReturnType<typeof db>, 'select'>,
  from: Date,
  to: Date
): PromiseLike<PaymentAttributionOrder[]> {
  return connection
    .select({
      status: order.status,
      createdAt: order.createdAt,
      paidAt: order.paidAt,
      refundedAt: order.refundedAt,
      currency: order.currency,
      amount: order.amount,
      paymentCurrency: order.paymentCurrency,
      paymentAmount: order.paymentAmount,
      refundAmount: order.refundAmount,
      paymentType: order.paymentType,
      paymentInterval: order.paymentInterval,
      paymentProvider: order.paymentProvider,
      checkoutInfo,
      signupSource: user.utmSource,
      signupMedium: user.utmMedium,
      signupReferrer: user.referrer,
    })
    .from(order)
    .leftJoin(user, eq(order.userId, user.id))
    .where(
      and(
        eligibleOrders,
        or(
          paidWithin(from, to),
          and(
            eq(order.status, 'refunded'),
            gt(order.refundAmount, 0),
            gte(order.refundedAt, from),
            lt(order.refundedAt, to)
          )
        )
      )
    );
}

/** The admin report handler must require admin.payments.read before calling. */
export async function getPaymentAttribution(
  range: TrafficRange
): Promise<PaymentAttributionReport> {
  const to = new Date();
  const from = new Date(
    range === 'today'
      ? utcDayStart(to.getTime())
      : to.getTime() - rangeDays[range] * dayMs
  );
  let ownHosts: string[] = [];
  try {
    ownHosts = [new URL(envConfigs.app_url).hostname];
  } catch {
    // Invalid site configuration cannot provide self-host evidence.
  }
  const rows = await selectPaymentAttributionOrders(db(), from, to);
  return summarizePaymentAttribution(range, from, to, rows, ownHosts);
}

/** The admin report handler must require admin.payments.read before calling. */
export async function getDailyPaymentCounts({
  range,
  granularity: requested,
  group,
}: {
  range: GrowthRange;
  granularity?: GrowthGranularity;
  group?: string;
}): Promise<DailyPaymentsReport> {
  const { granularity, since, until } = growthWindow(range, requested);
  const from = new Date(since);
  const to = new Date(until);
  const rows: {
    paidAt: Date | null;
    paymentProvider: string;
    checkoutInfo: string | null;
  }[] = await db()
    .select({
      paidAt: order.paidAt,
      paymentProvider: order.paymentProvider,
      checkoutInfo,
    })
    .from(order)
    .leftJoin(user, eq(order.userId, user.id))
    .where(and(eligibleOrders, paidWithin(from, to)));
  const counts = new Map<string, number>();
  for (const row of rows) {
    const evidence = paymentCheckoutEvidence(
      row.paymentProvider,
      row.checkoutInfo
    );
    if (!row.paidAt || !evidence) continue;
    if (group !== undefined && evidence.landing?.path !== group) continue;
    const bucket = growthBucket(row.paidAt, granularity);
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  return {
    range,
    granularity,
    group: group ?? null,
    from: from.toISOString(),
    to: to.toISOString(),
    points: [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([bucket, paidOrders]) => ({ bucket, paidOrders })),
  };
}
