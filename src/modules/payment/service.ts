import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  like,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, AtomicGuardError, guard } from '@/core/db/atomic';
import {
  AlipayProvider,
  CreemProvider,
  PaymentManager,
  StripeProvider,
  WechatPayProvider,
} from '@/core/payment';
import {
  PaymentStatus,
  PaymentType,
  RefundStatus,
  SubscriptionCycleType,
  type CheckoutSession,
  type PaymentEvent,
  type PaymentInfo,
  type PaymentOrder,
  type PaymentRefund,
  type PaymentRefundRequest,
  type PaymentSession,
  type SubscriptionInfo,
} from '@/core/payment/types';
import {
  WaffoCheckoutRejected,
  WaffoProvider,
  type WaffoPaymentEvent,
} from '@/core/payment/waffo';
import { credit, order, subscription } from '@/config/db/schema';
import type { PurchaseBonusSnapshot } from '@/config/pricing';
import { getWaffoCredentials, getWaffoProductId } from '@/config/waffo';
import { getAllConfigs } from '@/modules/config/service';
import {
  calculateCreditExpirationTime,
  planDeductForRefund,
} from '@/modules/credits/service';
import {
  planGuestPostFulfillment,
  planGuestPostRefund,
} from '@/modules/guest-posts/service';
import {
  notifyGuestPostSubmitted,
  notifyPaymentSuccess,
} from '@/modules/notify/service';
import {
  findByProviderSubscriptionId,
  findBySubscriptionNo,
  SubscriptionStatus,
  updateBySubscriptionNo,
  type NewSubscription,
  type UpdateSubscription,
} from '@/modules/subscriptions/service';
import { getSnowId, getUniSeq, getUuid, md5 } from '@/lib/hash';
import { packReferencePrefix } from '@/lib/pack-promo';
import {
  paymentLandingFields,
  type PaymentLanding,
} from '@/lib/payment-attribution';

import {
  closePackBonusOrder,
  finishPackBonusHold,
  readPackBonusHold,
} from './pack-bonus-hold';
import { reservePackPromoOrder } from './pack-promos';

// --- Order types ---

enum OrderStatus {
  PENDING = 'pending',
  CREATED = 'created',
  PAID = 'paid',
  FAILED = 'failed',
  REFUNDING = 'refunding', // claimed by an in-flight refund
  REFUNDED = 'refunded',
}

// A refund stuck in REFUNDING (crash between provider call and DB commit) can
// be retried after this long; provider idempotency keys make the retry safe.
const REFUND_STALE_MS = 5 * 60 * 1000;

type WaffoContext = { storeId: string; environment: string };

function waffoContext(configs: ReturnType<typeof getWaffoCredentials>) {
  return (
    configs && { storeId: configs.storeId, environment: configs.environment }
  );
}

function waffoSessionContext(
  session: PaymentSession
): WaffoContext | undefined {
  const { waffoStoreId, waffoEnvironment } = session.metadata || {};
  if (
    typeof waffoStoreId === 'string' &&
    typeof waffoEnvironment === 'string'
  ) {
    return { storeId: waffoStoreId, environment: waffoEnvironment };
  }
}

function assertWaffoContext(
  saved: string | null,
  expected: WaffoContext | undefined
) {
  const context = saved && JSON.parse(saved).waffo;
  if (
    context &&
    (!expected ||
      context.storeId !== expected.storeId ||
      context.environment !== expected.environment)
  ) {
    throw new Error('Waffo store or environment does not match the order');
  }
}

function assertWaffoPayment(
  info: PaymentInfo | undefined,
  amount: number,
  currency: string
) {
  const expectedCurrency = currency.toLowerCase();
  if (
    !info?.transactionId ||
    info.amount !== amount ||
    info.currency?.toLowerCase() !== expectedCurrency ||
    info.paymentCurrency?.toLowerCase() !== expectedCurrency ||
    !Number.isSafeInteger(info.paymentAmount) ||
    info.paymentAmount < amount ||
    info.paymentAmount <= 0
  ) {
    throw new Error(
      'Waffo payment amount, currency or transaction does not match the order'
    );
  }
}

function validWaffoPeriod(info: SubscriptionInfo) {
  return (
    Number.isFinite(info.currentPeriodStart?.getTime()) &&
    Number.isFinite(info.currentPeriodEnd?.getTime()) &&
    info.currentPeriodEnd > info.currentPeriodStart
  );
}

// --- Payment Manager ---

let manager: PaymentManager | null = null;
let managerConfigHash = '';

async function getPaymentManager(
  configs?: Record<string, string>
): Promise<PaymentManager> {
  const settings = configs ?? (await getAllConfigs());
  const c = (key: string) => settings[key] || '';
  const waffo = getWaffoCredentials(settings);

  // Rebuild manager if provider configs changed
  const hash = JSON.stringify([
    c('stripe_secret_key') || c('stripe_api_key'),
    c('creem_enabled'),
    c('creem_api_key'),
    c('alipay_app_id'),
    c('wechat_mch_id'),
    c('default_payment_provider'),
    c('waffo_enabled'),
    waffo,
  ]);
  if (manager && hash === managerConfigHash) return manager;

  manager = new PaymentManager();
  managerConfigHash = hash;

  const stripeKey = c('stripe_secret_key') || c('stripe_api_key');
  if (stripeKey) {
    const isDefault =
      !c('default_payment_provider') ||
      c('default_payment_provider') === 'stripe';
    manager.addProvider(
      new StripeProvider({
        secretKey: stripeKey,
        publishableKey: c('stripe_publishable_key'),
        signingSecret:
          c('stripe_signing_secret') || c('stripe_webhook_secret') || undefined,
        allowPromotionCodes: true,
        allowedPaymentMethods: ['card', 'wechat_pay', 'alipay'],
      }),
      isDefault
    );
  }

  if (c('creem_enabled') === 'true' && c('creem_api_key')) {
    const isDefault = c('default_payment_provider') === 'creem';
    manager.addProvider(
      new CreemProvider({
        apiKey: c('creem_api_key'),
        signingSecret: c('creem_signing_secret') || undefined,
        environment:
          c('creem_environment') === 'production' ? 'production' : 'sandbox',
      }),
      isDefault
    );
  }

  if (c('alipay_app_id') && c('alipay_private_key')) {
    const isDefault = c('default_payment_provider') === 'alipay';
    manager.addProvider(
      new AlipayProvider({
        appId: c('alipay_app_id'),
        privateKey: c('alipay_private_key'),
        alipayPublicKey: c('alipay_public_key'),
        notifyUrl: c('alipay_notify_url') || undefined,
      }),
      isDefault
    );
  }

  if (c('wechat_mch_id') && c('wechat_private_key')) {
    const isDefault = c('default_payment_provider') === 'wechat';
    manager.addProvider(
      new WechatPayProvider({
        appId: c('wechat_app_id'),
        mchId: c('wechat_mch_id'),
        apiV3Key: c('wechat_api_v3_key'),
        privateKey: c('wechat_private_key'),
        serialNo: c('wechat_serial_no'),
        notifyUrl: c('wechat_notify_url') || undefined,
        platformCert: c('wechat_platform_cert') || undefined,
      }),
      isDefault
    );
  }

  if (waffo) {
    manager.addProvider(
      new WaffoProvider(waffo),
      c('waffo_enabled') === 'true' && c('default_payment_provider') === 'waffo'
    );
  }

  return manager;
}

// --- Checkout ---

export async function createCheckout(params: {
  userId: string;
  userEmail?: string;
  paymentOrder: PaymentOrder;
  provider?: string;
  productName?: string;
  planName?: string;
  credits?: number;
  creditsValidDays?: number;
  purchaseBonus?: PurchaseBonusSnapshot;
  paymentLanding?: PaymentLanding;
  packPromo?: { id: string; revision: number };
  /** What the order buys beyond productId, `<kind>:<id>` (order.reference). */
  reference?: string;
}): Promise<CheckoutSession> {
  const {
    userId,
    userEmail,
    paymentOrder,
    provider,
    productName,
    planName,
    credits,
    creditsValidDays,
  } = params;
  const orderNo = getUniSeq('ORD');
  const configs = await getAllConfigs();
  const pm = await getPaymentManager(configs);
  const appUrl = configs.app_url || 'http://localhost:3000';

  // Resolve provider-specific product ID (e.g. Creem product_ids_mapping)
  const resolvedProvider =
    provider ||
    (configs.default_payment_provider === 'waffo'
      ? 'waffo'
      : pm.getDefaultProvider()?.name);
  if (
    resolvedProvider &&
    resolvedProvider !== 'waffo' &&
    pm.getProvider(resolvedProvider)?.name === 'waffo'
  ) {
    throw new Error('Requested payment provider is not available');
  }
  let resolvedProductId = paymentOrder.productId;
  const waffo =
    resolvedProvider === 'waffo' ? getWaffoCredentials(configs) : undefined;
  if (resolvedProvider === 'waffo') {
    resolvedProductId =
      paymentOrder.productId &&
      getWaffoProductId(configs, paymentOrder.productId);
    if (
      configs.waffo_enabled !== 'true' ||
      !waffo ||
      pm.getProvider('waffo')?.name !== 'waffo' ||
      !resolvedProductId ||
      params.reference?.startsWith('guest_post:')
    ) {
      throw new Error('Waffo is not available for this product');
    }
  }
  if (resolvedProvider === 'creem' && paymentOrder.productId) {
    const mapping = configs.creem_product_ids_mapping;
    if (mapping) {
      try {
        const map = JSON.parse(mapping) as Record<string, string>;
        if (map[paymentOrder.productId]) {
          resolvedProductId = map[paymentOrder.productId];
        }
      } catch {
        // invalid JSON — fall through with original productId
      }
    }
  }

  const finalSuccessUrl =
    paymentOrder.successUrl || `${appUrl}/settings/payments`;
  const callbackSuccessUrl = `${appUrl}/api/payment/callback?order_no=${orderNo}&redirect=${encodeURIComponent(finalSuccessUrl)}`;

  const sessionParams = {
    order: {
      ...paymentOrder,
      productId: resolvedProductId,
      orderNo,
      successUrl: callbackSuccessUrl,
      cancelUrl:
        paymentOrder.cancelUrl || `${appUrl}/settings/billing?canceled=1`,
    },
    provider: resolvedProvider === 'waffo' ? 'waffo' : provider,
  };
  const orderValues = {
    id: getUuid(),
    orderNo,
    userId,
    userEmail: userEmail || '',
    amount: paymentOrder.price?.amount || 0,
    currency: paymentOrder.price?.currency || 'usd',
    productId: paymentOrder.productId || '',
    productName: productName || null,
    planName: planName || null,
    creditsAmount: credits ?? null,
    creditsValidDays: creditsValidDays ?? null,
    paymentType: paymentOrder.type || 'one-time',
    paymentInterval: paymentOrder.plan?.interval || null,
    ...(waffo ? { paymentProductId: resolvedProductId } : {}),
    description: paymentOrder.description || '',
    reference: params.reference || null,
  };
  const checkoutSnapshot = {
    ...paymentLandingFields(params.paymentLanding),
    ...(waffo ? { waffo: waffoContext(waffo) } : {}),
    ...(params.purchaseBonus ? { purchaseBonus: params.purchaseBonus } : {}),
  };

  let session: CheckoutSession;
  if (params.packPromo) {
    const { packPromo, purchaseBonus } = params;
    if (!waffo || !purchaseBonus || purchaseBonus.campaignId !== packPromo.id)
      throw new AtomicGuardError('offer_changed');
    let reference: string | undefined;
    try {
      session = await new WaffoProvider(waffo).createPayment({
        order: sessionParams.order,
        beforeCreateSession: async () => {
          reference = await reservePackPromoOrder(
            {
              ...orderValues,
              status: OrderStatus.PENDING,
              paymentProvider: 'waffo',
              paymentSessionId: orderNo,
              checkoutInfo: JSON.stringify(checkoutSnapshot),
            },
            packPromo,
            purchaseBonus
          );
        },
      });
    } catch (error) {
      if (reference && error instanceof WaffoCheckoutRejected) {
        try {
          await closePackBonusOrder(
            { id: orderValues.id, reference },
            JSON.stringify({ status: 'session_rejected' })
          );
        } catch (closeError) {
          if (
            !(closeError instanceof AtomicGuardError) ||
            closeError.message !== 'Order already settled'
          )
            throw closeError;
        }
      }
      throw error;
    }
  } else {
    session = await pm.createPayment(sessionParams);
  }

  const checkoutFields = {
    paymentProvider: session.provider,
    paymentSessionId: session.checkoutInfo.sessionId,
    checkoutInfo: JSON.stringify({
      ...session.checkoutInfo,
      ...checkoutSnapshot,
    }),
    checkoutResult: JSON.stringify(session.checkoutResult),
    checkoutUrl: session.checkoutInfo.checkoutUrl,
  };
  if (params.packPromo) {
    // A callback can settle a pending order before the provider responds.
    await db()
      .update(order)
      .set({
        ...checkoutFields,
        status: sql`case when ${order.status} = 'pending' then 'created' else ${order.status} end`,
      })
      .where(eq(order.id, orderValues.id));
  } else {
    await db()
      .insert(order)
      .values({
        ...orderValues,
        ...checkoutFields,
        status: OrderStatus.CREATED,
      });
  }

  return session;
}

// --- Payment callback (return_url) ---

/**
 * One page for an operator or site scheduler. Expiry only selects orders to
 * check. The hold changes solely on an authoritative provider outcome.
 */
export async function reconcilePackBonusOrders(
  afterOrderNo?: string,
  now = Date.now()
) {
  const pageSize = 25;
  const rows: Pick<
    typeof order.$inferSelect,
    'orderNo' | 'checkoutResult' | 'createdAt'
  >[] = await db()
    .select({
      orderNo: order.orderNo,
      checkoutResult: order.checkoutResult,
      createdAt: order.createdAt,
    })
    .from(order)
    .where(
      and(
        eq(order.paymentProvider, 'waffo'),
        like(order.reference, `${packReferencePrefix}%`),
        inArray(order.status, [OrderStatus.CREATED, OrderStatus.PENDING]),
        isNull(order.deletedAt),
        afterOrderNo ? gt(order.orderNo, afterOrderNo) : undefined
      )
    )
    .orderBy(asc(order.orderNo))
    .limit(pageSize + 1);
  let checked = 0;
  let errors = 0;
  for (const row of rows.slice(0, pageSize)) {
    let expiresAt = NaN;
    try {
      if (row.checkoutResult)
        expiresAt = Date.parse(JSON.parse(row.checkoutResult)?.expiresAt);
    } catch {
      // An old or unreadable provider result uses the order age for scheduling.
    }
    const due = Number.isFinite(expiresAt)
      ? expiresAt
      : row.createdAt.getTime() + 86_400_000;
    if (now < due) continue;
    checked++;
    try {
      await handlePaymentCallback(row.orderNo);
    } catch {
      errors++;
    }
  }
  return {
    checked,
    errors,
    nextCursor: rows.length > pageSize ? rows[pageSize - 1].orderNo : null,
  };
}

export async function handlePaymentCallback(orderNo: string) {
  // Find the order
  const [existingOrder] = await db()
    .select()
    .from(order)
    .where(eq(order.orderNo, orderNo))
    .limit(1);

  if (!existingOrder) return;
  if (existingOrder.status === OrderStatus.PAID) return;

  // Query the payment provider for latest status
  const pm = await getPaymentManager();
  const provider = pm.getProvider(existingOrder.paymentProvider);
  if (!provider || provider.name !== existingOrder.paymentProvider) return;
  if (provider.name === 'waffo') {
    assertWaffoContext(
      existingOrder.checkoutInfo,
      waffoContext(getWaffoCredentials(await getAllConfigs()))
    );
  }

  const session = await provider.getPaymentSession({
    sessionId: existingOrder.paymentSessionId || existingOrder.orderNo,
  });

  // Reuse the same atomic success handler as the webhook so that
  // subscriptions are created and credits granted on synchronous return too.
  // This is important in environments where webhooks aren't reachable (e.g. localhost).
  await handleCheckoutSuccess(session, existingOrder.paymentProvider);
}

// --- Webhook handling ---

export async function handleWebhook(params: {
  req: Request;
  provider: string;
}): Promise<PaymentEvent> {
  const pm = await getPaymentManager();
  const provider = pm.getProvider(params.provider);
  if (!provider || provider.name !== params.provider) {
    throw new Error('Payment provider is not configured');
  }
  const event = await provider.getPaymentEvent({ req: params.req });
  if (provider.name === 'waffo') {
    const { refund } = event as WaffoPaymentEvent;
    if (refund) {
      await reconcileWaffoRefund(refund);
      return event;
    }
  }
  const session = event.paymentSession;
  if (!session) return event;

  const eventType = event.eventType;

  // Route event to appropriate handler
  if (eventType === 'checkout.success') {
    await handleCheckoutSuccess(session, params.provider);
  } else if (eventType === 'payment.success') {
    if (
      session.paymentInfo?.subscriptionCycleType ===
      SubscriptionCycleType.RENEWAL
    ) {
      await handleSubscriptionRenewal(session, params.provider);
      if (
        params.provider === 'waffo' &&
        session.metadata?.waffoEventType === 'subscription.recovered'
      ) {
        await updateWaffoSubscription(session);
      }
    } else {
      await handleCheckoutSuccess(session, params.provider);
    }
  } else if (eventType === 'subscribe.updated') {
    if (params.provider === 'waffo') await updateWaffoSubscription(session);
    else await handleSubscriptionUpdated(session, params.provider);
  } else if (eventType === 'subscribe.canceled') {
    if (params.provider === 'waffo') await updateWaffoSubscription(session);
    else await handleSubscriptionCanceled(session, params.provider);
  }

  return event;
}

// --- Checkout Success: update order + create subscription + grant credits ---

export async function handleCheckoutSuccess(session: any, provider: string) {
  // Different providers expose the session identifier under different keys.
  // We try the common shapes; for Alipay the natural key is out_trade_no
  // (which equals our orderNo and the value we stored in paymentSessionId).
  const result = session.paymentResult || {};
  const sessionId: string =
    session.checkoutSessionId ||
    result.id ||
    result.object?.id ||
    result.out_trade_no ||
    result.outTradeNo ||
    '';
  if (!sessionId) return;

  // Find order by session ID
  const [existingOrder] = await db()
    .select()
    .from(order)
    .where(
      and(
        eq(order.paymentSessionId, sessionId),
        eq(order.paymentProvider, provider),
        isNull(order.deletedAt)
      )
    )
    .limit(1);

  if (!existingOrder) {
    if (provider === 'waffo')
      throw new Error('Waffo checkout order is not available yet');
    return;
  }
  await settleCheckoutOrder(existingOrder, session, provider);
}

/**
 * Apply a checkout outcome to an order read moments earlier. The read can be
 * stale — a concurrent webhook or callback may have settled the order since —
 * so this re-checks atomically instead of trusting `existingOrder.status`.
 * Exported for tests that replay that race.
 */
export async function settleCheckoutOrder(
  existingOrder: typeof order.$inferSelect,
  session: any,
  provider: string
) {
  // Fast path only; the conditional update below is the real guard.
  if (
    existingOrder.status !== OrderStatus.CREATED &&
    existingOrder.status !== OrderStatus.PENDING
  )
    return;

  const packHold = readPackBonusHold(existingOrder.reference);
  if (
    packHold &&
    (provider !== 'waffo' || existingOrder.paymentProvider !== provider)
  )
    throw new Error('Unexpected provider for promotional checkout');
  const paymentInfo = session.paymentInfo;
  const subscriptionInfo = session.subscriptionInfo;

  if (session.paymentStatus === PaymentStatus.SUCCESS) {
    if (provider === 'waffo') {
      assertWaffoContext(
        existingOrder.checkoutInfo,
        waffoSessionContext(session)
      );
      assertWaffoPayment(
        paymentInfo,
        existingOrder.amount,
        existingOrder.currency
      );
      if (
        session.checkoutSessionId !== existingOrder.paymentSessionId ||
        Boolean(subscriptionInfo) !==
          (existingOrder.paymentType === PaymentType.SUBSCRIPTION) ||
        (subscriptionInfo &&
          (!session.subscriptionId ||
            subscriptionInfo.subscriptionId !== session.subscriptionId ||
            subscriptionInfo.interval !== existingOrder.paymentInterval ||
            !validWaffoPeriod(subscriptionInfo)))
      ) {
        throw new Error(
          'Waffo checkout reference or subscription does not match the order'
        );
      }
    }
    // CNY providers charge exactly the order amount (no coupons or tax on
    // their side), so any mismatch means the notification belongs to some
    // other trade — refuse to settle rather than grant on the wrong payment.
    if (
      (provider === 'alipay' || provider === 'wechat') &&
      paymentInfo?.amount !== existingOrder.amount
    ) {
      throw new Error(
        `Paid amount ${paymentInfo?.amount} does not match order ${existingOrder.orderNo} amount ${existingOrder.amount}`
      );
    }

    // Prepare order update
    const orderUpdate: Record<string, any> = {
      status: OrderStatus.PAID,
      paymentResult: JSON.stringify(session.paymentResult),
      paymentAmount: paymentInfo?.paymentAmount || null,
      paymentCurrency: paymentInfo?.paymentCurrency || null,
      paymentEmail: paymentInfo?.paymentEmail || null,
      paidAt: paymentInfo?.paidAt || new Date(),
      transactionId: paymentInfo?.transactionId || null,
      invoiceId: paymentInfo?.invoiceId || null,
      invoiceUrl: paymentInfo?.invoiceUrl || null,
      paymentUserName: paymentInfo?.paymentUserName || null,
      paymentUserId: paymentInfo?.paymentUserId || null,
      discountCode: paymentInfo?.discountCode || null,
      discountAmount: paymentInfo?.discountAmount || null,
    };

    // The webhook and the synchronous return (callback) both land here, often
    // at the same moment, so the status check above is only a fast path. The
    // guard re-checks inside the atomic write: exactly one caller moves the
    // order out of created/pending, and only that caller's grants commit —
    // all of it or none (D1 included; see core/db/atomic).
    const subscriptionNo =
      subscriptionInfo && session.subscriptionId ? getSnowId() : undefined;
    const subscriptionResult =
      provider === 'waffo'
        ? JSON.stringify({
            waffo: JSON.parse(existingOrder.checkoutInfo || '{}').waffo,
            eventTimestamp: session.metadata?.eventTimestamp,
          })
        : JSON.stringify(session.subscriptionResult);
    if (subscriptionNo) {
      orderUpdate.subscriptionNo = subscriptionNo;
      orderUpdate.subscriptionId = session.subscriptionId;
      orderUpdate.subscriptionResult = subscriptionResult;
    }

    const newSub: any = subscriptionNo && {
      id: getUuid(),
      subscriptionNo,
      userId: existingOrder.userId,
      userEmail: existingOrder.userEmail || existingOrder.paymentEmail || '',
      status: subscriptionInfo.status || SubscriptionStatus.ACTIVE,
      paymentProvider: provider,
      subscriptionId: session.subscriptionId,
      subscriptionResult,
      productId: existingOrder.productId,
      description: subscriptionInfo.description || 'Subscription Created',
      amount:
        provider === 'waffo' ? existingOrder.amount : subscriptionInfo.amount,
      currency:
        provider === 'waffo'
          ? existingOrder.currency
          : subscriptionInfo.currency,
      interval: subscriptionInfo.interval,
      intervalCount: subscriptionInfo.intervalCount,
      trialPeriodDays: subscriptionInfo.trialPeriodDays,
      currentPeriodStart: subscriptionInfo.currentPeriodStart,
      currentPeriodEnd: subscriptionInfo.currentPeriodEnd,
      billingUrl: subscriptionInfo.billingUrl,
      planName: existingOrder.planName || existingOrder.productName,
      productName: existingOrder.productName,
      creditsAmount: existingOrder.creditsAmount,
      creditsValidDays: existingOrder.creditsValidDays,
      paymentProductId: existingOrder.paymentProductId,
      paymentUserId: paymentInfo?.paymentUserId,
    };

    const credits = existingOrder.creditsAmount || 0;
    const newCredit: any = credits > 0 && {
      id: getUuid(),
      userId: existingOrder.userId,
      userEmail: existingOrder.userEmail || '',
      orderNo: existingOrder.orderNo,
      subscriptionNo: subscriptionNo || '',
      // One grant per order, enforced by the unique transaction_no.
      transactionNo: `grant_${existingOrder.orderNo}`,
      transactionType: 'grant',
      transactionScene:
        existingOrder.paymentType === 'subscription'
          ? 'subscription'
          : 'payment',
      credits,
      remainingCredits: credits,
      description: 'Grant credit',
      expiresAt: calculateCreditExpirationTime({
        creditsValidDays: existingOrder.creditsValidDays || 0,
        currentPeriodEnd: subscriptionInfo?.currentPeriodEnd,
      }),
      status: 'active',
    };

    // Guest post orders submit their draft for review in the same write.
    const guestPost = planGuestPostFulfillment(existingOrder);

    let claimed = false;
    try {
      await atomic((q) => [
        // 1. Claim: only an unpaid order can be settled.
        guard({
          table: order,
          column: 'userId',
          where: eq(order.id, existingOrder.id),
          // Unpaid, never paid before, and nothing granted for it yet: the
          // status alone isn't enough if anything ever moves a paid order back.
          require: and(
            inArray(order.status, [OrderStatus.CREATED, OrderStatus.PENDING]),
            isNull(order.paidAt),
            packHold
              ? eq(order.reference, existingOrder.reference!)
              : undefined,
            sql`not exists (select 1 from ${credit} where ${credit.orderNo} = ${existingOrder.orderNo} and ${credit.transactionType} = 'grant')`
          )!,
          message: 'Order already settled',
        }),
        q.update(order).set(orderUpdate).where(eq(order.id, existingOrder.id)),
        ...(packHold
          ? finishPackBonusHold(q, packHold, true, existingOrder.id)
          : []),
        // 2. Subscription, 3. credits.
        newSub && q.insert(subscription).values(newSub),
        newCredit && q.insert(credit).values(newCredit),
        // 4. Guest post: the paid draft enters review.
        ...(guestPost ? guestPost.steps(q) : []),
      ]);
      claimed = true;
    } catch (error) {
      if (
        !(error instanceof AtomicGuardError) ||
        error.message !== 'Order already settled'
      )
        throw error;
      // another request already handled it
    }

    // Outside the transaction: only announce orders that actually committed,
    // and only from the request that claimed them.
    if (claimed) {
      await notifyPaymentSuccess(existingOrder.orderNo);
      if (guestPost) await notifyGuestPostSubmitted(guestPost.guestPostId);
    }
  } else if (
    session.paymentStatus === PaymentStatus.FAILED ||
    session.paymentStatus === PaymentStatus.CANCELED
  ) {
    if (packHold) {
      // A payment attempt can fail while the Waffo checkout still accepts a retry.
      if (session.paymentStatus !== PaymentStatus.CANCELED) return;
      assertWaffoContext(
        existingOrder.checkoutInfo,
        waffoSessionContext(session)
      );
      if (
        provider !== 'waffo' ||
        session.checkoutSessionId !== existingOrder.orderNo
      )
        throw new Error('Invalid terminal Waffo checkout');
      try {
        await closePackBonusOrder(
          { id: existingOrder.id, reference: existingOrder.reference! },
          JSON.stringify(session.paymentResult ?? {})
        );
      } catch (error) {
        if (
          !(error instanceof AtomicGuardError) ||
          error.message !== 'Order already settled'
        )
          throw error;
      }
      return;
    }
    await db()
      .update(order)
      .set({
        status: OrderStatus.FAILED,
        paymentResult: JSON.stringify(session.paymentResult),
      })
      .where(
        and(
          eq(order.id, existingOrder.id),
          inArray(order.status, [OrderStatus.CREATED, OrderStatus.PENDING])
        )
      );
  }
}

// --- Subscription Renewal ---

export async function handleSubscriptionRenewal(
  session: any,
  provider: string
) {
  if (!session.subscriptionId || !session.subscriptionInfo) return;

  const existingSub = await findByProviderSubscriptionId({
    provider,
    subscriptionId: session.subscriptionId,
  });
  if (provider === 'waffo' && !existingSub) {
    throw new Error('Waffo subscription is not available yet');
  }
  if (!existingSub || !existingSub.amount || !existingSub.currency) return;

  const subscriptionInfo = session.subscriptionInfo;
  if (
    !subscriptionInfo.currentPeriodStart ||
    !subscriptionInfo.currentPeriodEnd
  )
    return;

  if (session.paymentStatus !== PaymentStatus.SUCCESS) return;

  const paymentInfo = session.paymentInfo;
  if (provider === 'waffo') {
    assertWaffoContext(
      existingSub.subscriptionResult,
      waffoSessionContext(session)
    );
    assertWaffoPayment(paymentInfo, existingSub.amount, existingSub.currency);
    if (
      !validWaffoPeriod(subscriptionInfo) ||
      subscriptionInfo.subscriptionId !== existingSub.subscriptionId
    ) {
      throw new Error('Waffo renewal has an invalid subscription period');
    }
  }

  // Idempotency: drop duplicate renewals for the same provider transaction.
  if (paymentInfo?.transactionId) {
    const [dup] = await db()
      .select({ id: order.id })
      .from(order)
      .where(
        and(
          eq(order.transactionId, paymentInfo.transactionId),
          eq(order.paymentProvider, provider)
        )
      )
      .limit(1);
    if (dup) return;
  }

  const periodStart = subscriptionInfo.currentPeriodStart;
  const periodEnd = subscriptionInfo.currentPeriodEnd;
  const renewalKey =
    provider === 'paypal' && paymentInfo?.transactionId
      ? paymentInfo.transactionId
      : periodStart.toISOString();
  const renewalOrderNo = `r${md5(`${existingSub.subscriptionNo}:${renewalKey}`).slice(0, 30)}`;

  const credits = existingSub.creditsAmount || 0;
  const newCredit: any = credits > 0 && {
    id: getUuid(),
    userId: existingSub.userId,
    userEmail: existingSub.userEmail || '',
    orderNo: renewalOrderNo,
    subscriptionNo: existingSub.subscriptionNo,
    transactionNo: `grant_${renewalOrderNo}`,
    transactionType: 'grant',
    transactionScene: 'renewal',
    credits,
    remainingCredits: credits,
    description: 'Grant credit',
    expiresAt: calculateCreditExpirationTime({
      creditsValidDays: existingSub.creditsValidDays || 0,
      currentPeriodEnd: subscriptionInfo.currentPeriodEnd,
    }),
    status: 'active',
  };

  try {
    await atomic((q) => [
      // The unique order number claims the paid period independently of
      // subscription status webhooks, which can advance the dates first.
      q.insert(order).values({
        id: getUuid(),
        orderNo: renewalOrderNo,
        userId: existingSub.userId,
        userEmail: existingSub.userEmail || '',
        status: OrderStatus.PAID,
        amount: existingSub.amount,
        currency: existingSub.currency,
        productId: existingSub.productId || '',
        paymentType: 'renew',
        paymentInterval: existingSub.interval || '',
        paymentProvider: provider,
        checkoutInfo:
          provider === 'waffo'
            ? JSON.stringify({
                waffo: JSON.parse(existingSub.subscriptionResult || '{}').waffo,
              })
            : '',
        description: 'Subscription Renewal',
        productName: existingSub.productName || '',
        planName: existingSub.planName || '',
        creditsAmount: existingSub.creditsAmount,
        creditsValidDays: existingSub.creditsValidDays,
        paymentProductId: existingSub.paymentProductId || '',
        paymentResult: JSON.stringify(session.paymentResult),
        paymentAmount: paymentInfo?.paymentAmount,
        paymentCurrency: paymentInfo?.paymentCurrency,
        paymentEmail: paymentInfo?.paymentEmail,
        paidAt: paymentInfo?.paidAt || new Date(),
        invoiceId: paymentInfo?.invoiceId,
        invoiceUrl: paymentInfo?.invoiceUrl,
        subscriptionNo: existingSub.subscriptionNo,
        subscriptionId: session.subscriptionId,
        transactionId: paymentInfo?.transactionId,
        paymentUserName: paymentInfo?.paymentUserName,
        paymentUserId: paymentInfo?.paymentUserId,
      }),
      q
        .update(subscription)
        .set({ currentPeriodStart: periodStart, currentPeriodEnd: periodEnd })
        .where(
          and(
            eq(subscription.subscriptionNo, existingSub.subscriptionNo),
            provider === 'waffo'
              ? ne(subscription.status, SubscriptionStatus.CANCELED)
              : undefined,
            or(
              isNull(subscription.currentPeriodStart),
              lt(subscription.currentPeriodStart, periodStart)
            )
          )
        ),
      newCredit && q.insert(credit).values(newCredit),
    ]);
  } catch (error) {
    const [committed] = await db()
      .select({ id: order.id })
      .from(order)
      .where(eq(order.orderNo, renewalOrderNo))
      .limit(1);
    if (committed) return;
    throw error;
  }

  await notifyPaymentSuccess(renewalOrderNo);
}

// --- Subscription Updated ---

async function updateWaffoSubscription(session: PaymentSession) {
  const info = session.subscriptionInfo;
  const status = info?.status || session.metadata?.waffoStatus;
  if (
    !session.subscriptionId ||
    !Object.values(SubscriptionStatus).includes(status)
  ) {
    throw new Error('Waffo subscription status is missing');
  }
  const existing = await findByProviderSubscriptionId({
    provider: 'waffo',
    subscriptionId: session.subscriptionId,
  });
  if (!existing) throw new Error('Waffo subscription is not available yet');

  assertWaffoContext(existing.subscriptionResult, waffoSessionContext(session));
  const snapshot = JSON.parse(existing.subscriptionResult || '{}');
  const eventTimestamp = session.metadata?.eventTimestamp;
  if (
    typeof eventTimestamp !== 'string' ||
    !Number.isFinite(Date.parse(eventTimestamp))
  ) {
    throw new Error('Waffo subscription event has an invalid timestamp');
  }
  if (
    existing.status === SubscriptionStatus.CANCELED ||
    Date.parse(snapshot.eventTimestamp) >= Date.parse(eventTimestamp)
  )
    return existing;

  // Compare the stored event so concurrent status updates cannot undo one another.
  // The paid-period handler owns the separate billing date fields.
  await db()
    .update(subscription)
    .set({
      status,
      subscriptionResult: JSON.stringify({ ...snapshot, eventTimestamp }),
      canceledAt: info?.canceledAt || session.metadata?.waffoCanceledAt || null,
      canceledEndAt:
        info?.canceledEndAt ||
        session.metadata?.waffoCanceledEndAt ||
        (status === SubscriptionStatus.PENDING_CANCEL
          ? existing.currentPeriodEnd
          : null),
      canceledReason: info?.canceledReason || '',
      canceledReasonType: info?.canceledReasonType || '',
    })
    .where(
      and(
        eq(subscription.id, existing.id),
        ne(subscription.status, SubscriptionStatus.CANCELED),
        existing.subscriptionResult === null
          ? isNull(subscription.subscriptionResult)
          : eq(subscription.subscriptionResult, existing.subscriptionResult)
      )
    );
  const updated = await findBySubscriptionNo(existing.subscriptionNo);
  if (
    !updated ||
    (updated.status !== SubscriptionStatus.CANCELED &&
      !(
        Date.parse(
          JSON.parse(updated.subscriptionResult || '{}').eventTimestamp
        ) >= Date.parse(eventTimestamp)
      ))
  ) {
    throw new Error('Waffo subscription changed while it was being updated');
  }
  return updated;
}

async function handleSubscriptionUpdated(session: any, provider: string) {
  if (!session.subscriptionId || !session.subscriptionInfo) return;

  const existingSub = await findByProviderSubscriptionId({
    provider,
    subscriptionId: session.subscriptionId,
  });
  if (!existingSub) return;

  const info = session.subscriptionInfo;
  await updateBySubscriptionNo(existingSub.subscriptionNo, {
    status: info.status,
    currentPeriodStart: info.currentPeriodStart,
    currentPeriodEnd: info.currentPeriodEnd,
    canceledAt: info.canceledAt || null,
    canceledEndAt: info.canceledEndAt || null,
    canceledReason: info.canceledReason || '',
    canceledReasonType: info.canceledReasonType || '',
  });
}

// --- Subscription Canceled ---

async function handleSubscriptionCanceled(session: any, provider: string) {
  if (!session.subscriptionId || !session.subscriptionInfo) return;

  const existingSub = await findByProviderSubscriptionId({
    provider,
    subscriptionId: session.subscriptionId,
  });
  if (!existingSub) return;

  const info = session.subscriptionInfo;
  await updateBySubscriptionNo(existingSub.subscriptionNo, {
    status: SubscriptionStatus.CANCELED,
    canceledAt: info.canceledAt,
    canceledEndAt: info.canceledEndAt,
    canceledReason: info.canceledReason,
    canceledReasonType: info.canceledReasonType,
  });
}

// --- Cancel subscription (user-initiated) ---

export async function cancelUserSubscription(params: {
  userId: string;
  subscriptionNo: string;
}) {
  const { userId, subscriptionNo } = params;

  const sub = await findBySubscriptionNo(subscriptionNo);
  if (!sub) throw new Error('Subscription not found');
  if (sub.userId !== userId) throw new Error('Forbidden');

  if (
    sub.status === SubscriptionStatus.CANCELED ||
    sub.status === SubscriptionStatus.EXPIRED
  ) {
    return sub;
  }

  const pm = await getPaymentManager();
  const provider = pm.getProvider(sub.paymentProvider);
  if (
    !provider ||
    provider.name !== sub.paymentProvider ||
    !provider.cancelSubscription
  ) {
    throw new Error('Cancellation not supported for this provider');
  }
  if (provider.name === 'waffo') {
    assertWaffoContext(
      sub.subscriptionResult,
      waffoContext(getWaffoCredentials(await getAllConfigs()))
    );
  }

  const session = await provider.cancelSubscription({
    subscriptionId: sub.subscriptionId,
  });

  const info = session.subscriptionInfo;
  if (provider.name === 'waffo') {
    return updateWaffoSubscription(session);
  }
  const updated = await updateBySubscriptionNo(subscriptionNo, {
    status: info?.status || SubscriptionStatus.CANCELED,
    canceledAt: info?.canceledAt || new Date(),
    canceledEndAt: info?.canceledEndAt || null,
    canceledReason: info?.canceledReason || 'Canceled by user',
    canceledReasonType: info?.canceledReasonType || 'user_request',
  });

  return updated;
}

// --- Refund (admin-initiated) ---

async function reconcileWaffoRefund(
  notification: NonNullable<WaffoPaymentEvent['refund']>
) {
  const { refundReference, transactionId, currency, refund } = notification;
  // The template only applies refunds requested through its admin flow.
  if (!refundReference) return;
  const [existing] = await db()
    .select()
    .from(order)
    .where(
      and(
        eq(order.orderNo, refundReference),
        eq(order.paymentProvider, 'waffo'),
        eq(order.transactionId, transactionId),
        isNull(order.deletedAt)
      )
    )
    .limit(1);
  if (!existing || existing.status !== OrderStatus.REFUNDING) return;

  assertWaffoContext(
    existing.checkoutInfo,
    waffoContext(getWaffoCredentials(await getAllConfigs()))
  );
  if (
    currency.toLowerCase() !==
      (existing.paymentCurrency || existing.currency).toLowerCase() ||
    (notification.originalAmount !== undefined &&
      notification.originalAmount !== existing.paymentAmount) ||
    (refund.status === RefundStatus.SUCCEEDED &&
      refund.amount !== existing.paymentAmount)
  ) {
    throw new Error('Waffo refund does not match the full charge');
  }
  const saved = JSON.parse(existing.refundResult || '{}');
  if (!saved.options) {
    throw new Error('Waffo refund is not ready to reconcile');
  }
  if (saved.status !== RefundStatus.PENDING) {
    // The notification may arrive before the create-ticket response is stored.
    // Save the original choices and use a read-only provider query to reconcile.
    await db()
      .update(order)
      .set({
        refundResult: JSON.stringify({
          status: RefundStatus.PENDING,
          refund,
          options: saved.options,
        }),
      })
      .where(
        and(
          eq(order.id, existing.id),
          eq(order.status, OrderStatus.REFUNDING),
          eq(order.refundResult, existing.refundResult!)
        )
      );
  }
  try {
    const result = await refundOrder({
      orderNo: existing.orderNo,
      operatorId: saved.options.operatorId,
    });
    if (result.refundStatus === RefundStatus.PENDING) {
      throw new Error('Waffo refund result is not available yet');
    }
  } catch (error) {
    // A confirmed provider decline releases the claim and is safe to ack.
    const [latest] = await db()
      .select({ status: order.status })
      .from(order)
      .where(eq(order.id, existing.id))
      .limit(1);
    if (
      latest?.status === OrderStatus.REFUNDED ||
      (refund.status === RefundStatus.FAILED &&
        latest?.status === OrderStatus.PAID)
    )
      return;
    throw error;
  }
}

export async function refundOrder(params: {
  orderNo: string;
  operatorId: string;
  reason?: string;
  deductCredits?: number; // defaults to the credits this order granted
  cancelSubscription?: boolean;
}) {
  const { orderNo } = params;

  const [existingOrder] = await db()
    .select()
    .from(order)
    .where(and(eq(order.orderNo, orderNo), isNull(order.deletedAt)))
    .limit(1);
  if (!existingOrder) throw new Error('Order not found');
  const previousResult = existingOrder.refundResult
    ? JSON.parse(existingOrder.refundResult)
    : null;
  const pending =
    existingOrder.status === OrderStatus.REFUNDING &&
    previousResult?.status === RefundStatus.PENDING
      ? previousResult
      : null;
  const { operatorId, reason, deductCredits, cancelSubscription } =
    (existingOrder.status === OrderStatus.REFUNDING &&
      previousResult?.options) ||
    params;

  const staleBefore = new Date(Date.now() - REFUND_STALE_MS);
  if (
    !pending &&
    existingOrder.status !== OrderStatus.PAID &&
    !(
      existingOrder.status === OrderStatus.REFUNDING &&
      existingOrder.updatedAt < staleBefore
    )
  ) {
    throw new Error(
      existingOrder.status === OrderStatus.REFUNDING
        ? 'A refund for this order is already in progress'
        : `Only paid orders can be refunded (status: ${existingOrder.status})`
    );
  }

  // Resolve the provider BEFORE claiming. getProvider() falls back to the
  // default provider, so check the name — never refund through the wrong one.
  const paidAmount = existingOrder.paymentAmount ?? existingOrder.amount;
  const pm = await getPaymentManager();
  const provider = pm.getProvider(existingOrder.paymentProvider);
  const isWaffo = existingOrder.paymentProvider === 'waffo';
  if (isWaffo) {
    assertWaffoContext(
      existingOrder.checkoutInfo,
      waffoContext(getWaffoCredentials(await getAllConfigs()))
    );
    if (
      !existingOrder.transactionId ||
      !existingOrder.paymentAmount ||
      !existingOrder.paymentCurrency ||
      existingOrder.paymentAmount <= 0
    ) {
      throw new Error('Waffo charged amount or payment reference is missing');
    }
  }
  if (paidAmount > 0) {
    if (
      !provider ||
      provider.name !== existingOrder.paymentProvider ||
      !provider.refundPayment
    ) {
      throw new Error(
        `Refund is not supported for provider '${existingOrder.paymentProvider}' (not configured or no refund API)`
      );
    }
  }

  // 1. Claim the order so a double click can't refund twice. The token
  //    check works on every dialect without relying on affected-row counts.
  let claim = pending
    ? existingOrder.refundResult!
    : JSON.stringify({
        claim: getUuid(),
        ...(isWaffo
          ? {
              options: {
                operatorId,
                reason,
                deductCredits,
                cancelSubscription,
              },
            }
          : {}),
      });
  if (!pending) {
    await db()
      .update(order)
      .set({ status: OrderStatus.REFUNDING, refundResult: claim })
      .where(
        and(
          eq(order.id, existingOrder.id),
          or(
            eq(order.status, OrderStatus.PAID),
            and(
              eq(order.status, OrderStatus.REFUNDING),
              existingOrder.refundResult === null
                ? isNull(order.refundResult)
                : eq(order.refundResult, existingOrder.refundResult),
              lt(order.updatedAt, staleBefore)
            )
          )
        )
      );
    const [claimed] = await db()
      .select({ refundResult: order.refundResult })
      .from(order)
      .where(eq(order.id, existingOrder.id))
      .limit(1);
    if (claimed?.refundResult !== claim) {
      throw new Error('A refund for this order is already in progress');
    }
  }

  // 2. Refund at the provider. On failure, release the claim.
  let refund: PaymentRefund | null = null;
  const request: PaymentRefundRequest = {
    orderNo: existingOrder.orderNo,
    sessionId: existingOrder.paymentSessionId || undefined,
    transactionId: existingOrder.transactionId || undefined,
    invoiceId: existingOrder.invoiceId || undefined,
    paymentType: existingOrder.paymentType || undefined,
    amount: isWaffo ? paidAmount : existingOrder.amount,
    currency: isWaffo ? existingOrder.paymentCurrency! : existingOrder.currency,
    reason,
  };
  if (pending) {
    refund = provider?.getRefund
      ? await provider.getRefund({ ...request, refundId: pending.refundId })
      : pending.refund;
  } else if (paidAmount > 0 && provider?.refundPayment) {
    try {
      refund = await provider.refundPayment(request);
    } catch (error) {
      if (!isWaffo) {
        await db()
          .update(order)
          .set({ status: OrderStatus.PAID, refundResult: null })
          .where(
            and(eq(order.id, existingOrder.id), eq(order.refundResult, claim))
          );
      }
      throw error;
    }
  }

  const creditsToDeduct = Math.max(
    0,
    Math.floor(deductCredits ?? existingOrder.creditsAmount ?? 0)
  );
  const refundAmount = refund?.amount ?? paidAmount;
  if (
    isWaffo &&
    refund?.status === RefundStatus.SUCCEEDED &&
    refund.amount !== paidAmount
  ) {
    throw new Error('Waffo refund does not match the full charge');
  }
  if (refund?.status === RefundStatus.FAILED) {
    await db()
      .update(order)
      .set({ status: OrderStatus.PAID, refundResult: JSON.stringify(refund) })
      .where(
        and(eq(order.id, existingOrder.id), eq(order.refundResult, claim))
      );
    throw new Error('The payment provider declined the refund');
  }
  if (refund?.status === RefundStatus.PENDING) {
    if (!pending) {
      await db()
        .update(order)
        .set({
          refundResult: JSON.stringify({
            status: RefundStatus.PENDING,
            refundId: refund.refundId,
            refund,
            options: { operatorId, reason, deductCredits, cancelSubscription },
          }),
        })
        .where(
          and(eq(order.id, existingOrder.id), eq(order.refundResult, claim))
        );
    }
    return {
      orderNo,
      refundId: refund.refundId || null,
      refundStatus: RefundStatus.PENDING,
      refundAmount,
      creditsDeducted: 0,
      creditsRequested: creditsToDeduct,
      subscriptionCanceled: false,
      subscriptionError: undefined,
    };
  }

  // 3. Atomically deduct credits + mark the order refunded.
  let creditsDeducted = 0;
  try {
    const deduction = await planDeductForRefund({
      userId: existingOrder.userId,
      userEmail: existingOrder.userEmail || '',
      orderNo: existingOrder.orderNo,
      credits: creditsToDeduct,
      description: `Refund ${existingOrder.orderNo}`,
    });
    await atomic((q) => [
      guard({
        table: order,
        column: 'userId',
        where: eq(order.id, existingOrder.id),
        require: and(
          eq(order.status, OrderStatus.REFUNDING),
          eq(order.refundResult, claim)
        )!,
        message: 'Order refund claim lost',
      }),
      ...deduction.steps(q),
      // A refunded guest post order rejects (or takes down) its submission.
      ...planGuestPostRefund(existingOrder.orderNo)(q),
      q
        .update(order)
        .set({
          status: OrderStatus.REFUNDED,
          refundAmount,
          refundedAt: new Date(),
          refundResult: JSON.stringify({
            refundId: refund?.refundId || null,
            status: refund?.status || 'succeeded',
            reason: reason || '',
            operatorId,
            creditsDeducted: deduction.deducted,
            providerResult: refund?.refundResult ?? null,
          }),
        })
        .where(eq(order.id, existingOrder.id)),
    ]);
    creditsDeducted = deduction.deducted;
  } catch (error: any) {
    if (isWaffo && error instanceof AtomicGuardError) {
      const [latest] = await db()
        .select({ status: order.status, refundResult: order.refundResult })
        .from(order)
        .where(eq(order.id, existingOrder.id))
        .limit(1);
      if (latest?.status === OrderStatus.REFUNDED) {
        const saved = JSON.parse(latest.refundResult || '{}');
        return {
          orderNo,
          refundId: saved.refundId || null,
          refundStatus: RefundStatus.SUCCEEDED,
          refundAmount,
          creditsDeducted: saved.creditsDeducted || 0,
          creditsRequested: creditsToDeduct,
          subscriptionCanceled: false,
          subscriptionError: undefined,
        };
      }
    }
    // The provider has already refunded; leave the order in REFUNDING so it
    // can be retried (idempotently) instead of looking like a paid order.
    throw new Error(
      `Refund was issued at the provider but saving it failed: ${error?.message || error}. Retry in a few minutes.`
    );
  }

  // 4. Optionally cancel the subscription — best effort, after the refund
  //    is recorded, so a cancel failure never hides a completed refund.
  let subscriptionCanceled = false;
  let subscriptionError: string | undefined;
  if (cancelSubscription && existingOrder.subscriptionNo) {
    try {
      const sub = await findBySubscriptionNo(existingOrder.subscriptionNo);
      if (
        sub &&
        sub.status !== SubscriptionStatus.CANCELED &&
        sub.status !== SubscriptionStatus.EXPIRED
      ) {
        const subProvider = pm.getProvider(sub.paymentProvider);
        if (
          !subProvider ||
          subProvider.name !== sub.paymentProvider ||
          !subProvider.cancelSubscription
        ) {
          throw new Error('Cancellation not supported for this provider');
        }
        const session = await subProvider.cancelSubscription({
          subscriptionId: sub.subscriptionId,
        });
        const info = session.subscriptionInfo;
        if (subProvider.name === 'waffo') {
          await updateWaffoSubscription(session);
        } else {
          await updateBySubscriptionNo(sub.subscriptionNo, {
            status: info?.status || SubscriptionStatus.CANCELED,
            canceledAt: info?.canceledAt || new Date(),
            canceledEndAt: info?.canceledEndAt || null,
            canceledReason: reason || 'Refunded by admin',
            canceledReasonType: 'refund',
          });
        }
      }
      subscriptionCanceled = true;
    } catch (error: any) {
      subscriptionError = error?.message || String(error);
    }
  }

  return {
    orderNo: existingOrder.orderNo,
    refundId: refund?.refundId || null,
    refundStatus: refund?.status || 'succeeded',
    refundAmount,
    creditsDeducted,
    creditsRequested: creditsToDeduct,
    subscriptionCanceled,
    subscriptionError,
  };
}

// --- Query helpers ---

export async function getUserOrders(userId: string) {
  return db()
    .select()
    .from(order)
    .where(and(eq(order.userId, userId), isNull(order.deletedAt)))
    .orderBy(desc(order.createdAt));
}
