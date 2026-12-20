import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNull,
  notLike,
  or,
  type SQL,
} from 'drizzle-orm';

import { affectedRows, db } from '@/core/db';
import { guestIdentity, order, user } from '@/config/db/schema';
import { packReferencePrefix } from '@/lib/pack-promo';
import { respData, respErr, respOk } from '@/lib/resp';
import { keywordMatch } from '@/lib/sql-search';

import { canOperate } from '../auth';
import type { AdminHandlerContext } from '../types';

/**
 * The only status edit allowed by hand: closing an order that was never paid.
 * Money states (paid, refunding, refunded) only change through the payment
 * flows — moving a paid order back to pending would let the provider's next
 * notification settle it, and grant its credits, a second time.
 */
const CLOSABLE_STATUSES = ['created', 'pending'];
const CLOSED_STATUS = 'failed';

export async function GET({ request, actor }: AdminHandlerContext) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1'));
    const pageSize = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get('pageSize') || '20'))
    );
    const offset = (page - 1) * pageSize;

    const status = searchParams.get('status');
    const paymentType = searchParams.get('paymentType');
    const search = searchParams.get('search');
    const userId = searchParams.get('userId');

    const userType = searchParams.get('userType');
    const guestLink = and(
      eq(user.id, guestIdentity.id),
      eq(user.type, 'guest')
    );
    const conditions: SQL[] = [isNull(order.deletedAt)];
    if (userType) conditions.push(eq(user.type, userType));
    if (userId) conditions.push(eq(order.userId, userId));
    if (status) conditions.push(eq(order.status, status));
    if (paymentType) conditions.push(eq(order.paymentType, paymentType));
    const identity = canOperate(actor, 'admin.users.read');
    const keyword = keywordMatch(search, {
      contains: [
        order.orderNo,
        ...(identity
          ? [
              order.userEmail,
              order.paymentEmail,
              user.email,
              guestIdentity.email,
              user.name,
            ]
          : []),
      ],
      exact: [
        order.userId,
        order.transactionId,
        order.paymentSessionId,
        order.subscriptionId,
      ],
    });
    if (keyword) conditions.push(keyword);

    const where = and(...conditions);

    const [totalResult] = await db()
      .select({ count: count() })
      .from(order)
      .leftJoin(user, eq(order.userId, user.id))
      .leftJoin(guestIdentity, guestLink)
      .where(where);
    const total = totalResult.count;

    const orders = await db()
      .select({
        id: order.id,
        orderNo: order.orderNo,
        userId: order.userId,
        status: order.status,
        amount: order.amount,
        currency: order.currency,
        paymentType: order.paymentType,
        paymentProvider: order.paymentProvider,
        productId: order.productId,
        productName: order.productName,
        description: order.description,
        createdAt: order.createdAt,
        paidAt: order.paidAt,
        paymentAmount: order.paymentAmount,
        creditsAmount: order.creditsAmount,
        subscriptionNo: order.subscriptionNo,
        refundAmount: order.refundAmount,
        refundedAt: order.refundedAt,
        userType: user.type,
        ...(identity
          ? {
              userName: user.name,
              userEmail: order.userEmail,
              guestEmail: guestIdentity.email,
              userImage: user.image,
              userAccountEmail: user.email,
            }
          : {}),
      })
      .from(order)
      .leftJoin(user, eq(order.userId, user.id))
      .leftJoin(guestIdentity, guestLink)
      .where(where)
      .orderBy(desc(order.createdAt), desc(order.id))
      .limit(pageSize)
      .offset(offset);

    return respData({
      items: orders,
      total,
      canEdit: canOperate(actor, 'admin.payments.write'),
      canRefund: canOperate(actor, 'admin.payments.refund'),
    });
  } catch {
    return respErr('Internal error', { status: 500 });
  }
}

export async function PATCH({ request, actor }: AdminHandlerContext) {
  try {
    const { orderNo, status, productId, productName, description } =
      await request.json();
    if (!orderNo) return respErr('orderNo is required');
    const [current] = await db()
      .select({ status: order.status, reference: order.reference })
      .from(order)
      .where(and(eq(order.orderNo, orderNo), isNull(order.deletedAt)))
      .limit(1);
    if (!current) return respErr('Order not found');
    // The edit form always sends the current status; only a real change is checked.
    const statusChange =
      status !== undefined && status !== '' && status !== current.status;
    if (
      statusChange &&
      !(status === CLOSED_STATUS && CLOSABLE_STATUSES.includes(current.status))
    )
      return respErr(
        'Only an unpaid (created/pending) order can be closed as failed; payment states change through checkout and refunds'
      );

    if (statusChange && current.reference?.startsWith(packReferencePrefix))
      return respErr(
        'A promotional checkout must be closed through payment reconciliation'
      );

    const patch: Record<string, unknown> = {};
    if (statusChange) patch.status = status;
    if (productId !== undefined) patch.productId = productId;
    if (productName !== undefined) patch.productName = productName;
    if (description !== undefined) patch.description = description;
    if (Object.keys(patch).length === 0) return respErr('No fields to update');

    if (statusChange) {
      // Conditional: a webhook may settle the order between the read and here.
      const result = await db()
        .update(order)
        .set(patch)
        .where(
          and(
            eq(order.orderNo, orderNo),
            isNull(order.deletedAt),
            inArray(order.status, CLOSABLE_STATUSES),
            or(
              isNull(order.reference),
              notLike(order.reference, `${packReferencePrefix}%`)
            )
          )
        );
      if (affectedRows(result) === 0)
        return respErr('Order status changed; reload and retry');
      return respOk();
    }
    const result = await db()
      .update(order)
      .set(patch)
      .where(and(eq(order.orderNo, orderNo), isNull(order.deletedAt)));
    if (affectedRows(result) === 0) return respErr('Order not found');
    return respOk();
  } catch {
    return respErr('Internal error', { status: 500 });
  }
}
