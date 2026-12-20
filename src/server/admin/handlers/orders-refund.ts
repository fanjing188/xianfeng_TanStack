import { refundOrder } from '@/modules/payment/service';
import { respData, respErr } from '@/lib/resp';

import type { AdminHandlerContext } from '../types';

export async function POST({ request, actor }: AdminHandlerContext) {
  try {
    const { orderNo, reason, deductCredits, cancelSubscription } =
      await request.json();
    if (!orderNo) return respErr('orderNo is required');

    const result = await refundOrder({
      orderNo,
      operatorId: actor.userId,
      reason,
      deductCredits,
      cancelSubscription,
    });
    return respData({
      orderNo: result.orderNo,
      refundId: result.refundId,
      refundStatus: result.refundStatus,
      refundAmount: result.refundAmount,
      creditsDeducted: result.creditsDeducted,
      creditsRequested: result.creditsRequested,
      subscriptionCanceled: result.subscriptionCanceled,
      subscriptionError: result.subscriptionError
        ? 'Subscription cancellation needs verification'
        : undefined,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (
      [
        'Order not found',
        'The payment provider declined the refund',
        'A refund for this order is already in progress',
      ].includes(message)
    )
      return respErr(message);
    if (message.startsWith('Only paid orders can be refunded'))
      return respErr('Only paid orders can be refunded');
    return respErr('Refund outcome needs verification', { status: 500 });
  }
}
