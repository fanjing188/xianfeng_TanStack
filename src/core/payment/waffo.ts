import { signWaffoRequest, verifyWaffoWebhook } from '@/lib/waffo-signature';

import {
  PaymentEventType,
  PaymentInterval,
  PaymentStatus,
  PaymentType,
  RefundStatus,
  SubscriptionCycleType,
  SubscriptionStatus,
  WebhookIgnoredError,
  type CheckoutSession,
  type PaymentEvent,
  type PaymentInfo,
  type PaymentOrder,
  type PaymentProvider,
  type PaymentRefund,
  type PaymentRefundRequest,
  type PaymentSession,
  type SubscriptionInfo,
} from './types';

const API_ORIGIN = 'https://api.waffo.ai';
const CHECKOUT_HOSTS = new Set(['checkout.waffo.ai', 'pancake.waffo.ai']);
const WEBHOOK_TOLERANCE_MS = 45 * 60 * 1000;

export type WaffoConfigs = {
  merchantId: string;
  storeId: string;
  privateKey: string;
  webhookPublicKey: string;
  environment: 'test' | 'prod';
};

export class WaffoCheckoutRejected extends Error {}

export class WaffoInvalidWebhookError extends Error {
  readonly invalidWaffoWebhook = true;
}

type WaffoLifecycle = {
  subscriptionId: string;
  status: SubscriptionStatus;
  canceledAt?: Date;
  canceledEndAt?: Date;
  timestamp: string;
};

export type WaffoPaymentEvent = PaymentEvent & {
  refund?: {
    transactionId: string;
    orderNo?: string;
    refundReference?: string;
    currency: string;
    originalAmount?: number;
    refund: PaymentRefund;
  };
};

type WaffoPrice = {
  subtotal?: string;
  taxAmount?: string;
  total?: string;
  listTotal?: string;
  discountAmount?: string;
};

type WaffoMetadata = string | Record<string, unknown> | null;
type WaffoMoney = { amount: string; currency: string };

type WaffoPayload = {
  orderId?: string;
  orderStatus?: string;
  orderMerchantExternalId?: string;
  buyerEmail?: string;
  currency?: string;
  orderMetadata?: WaffoMetadata;
  chargedAmount?: string;
  listPrice?: WaffoPrice;
  amount?: string;
  subtotal?: string;
  taxAmount?: string;
  total?: string;
  paymentId?: string;
  paymentStatus?: string;
  paymentTimestamp?: string;
  periodNumber?: number;
  billingPeriod?: string;
  currentPeriodStart?: string;
  currentPeriodEnd?: string;
  canceledAt?: string;
  refundedAmount?: string;
  originalChargedAmount?: string;
  refundTicketMerchantExternalId?: string;
  refundStatus?: string;
};

type WaffoWebhook = {
  eventId: string;
  eventType: string;
  timestamp: string;
  mode: string;
  storeId: string;
  data: WaffoPayload;
};

type WaffoProduct = {
  id: string;
  status: string;
  billingPeriod?: string;
  hasProdVersion: boolean;
  versions: { isTestVersion: boolean; isProdVersion: boolean }[];
  prices: {
    currency: string;
    priceInfo: { amount: string; taxCategory: string };
  }[];
};

type WaffoPayment = {
  id: string;
  orderId: string;
  orderMerchantExternalId: string;
  status: string;
  amount?: WaffoMoney;
  pspAmountDetails?: {
    settlementCurrency?: string | null;
    settlementAmount?: string | null;
  };
  snapshotAmountDetails?: WaffoPrice & { currency: string };
  createdAt?: string;
  periodNumber?: number;
};

type WaffoOrder = {
  id: string;
  store?: { id: string };
  orderMerchantExternalId: string;
  status: string;
  buyerEmail?: string;
  currency?: string;
  metadata?: WaffoMetadata;
  billingPeriod?: string;
  currentPeriodNumber?: number;
  currentPeriodStart?: string;
  currentPeriodEnd?: string;
  canceledAt?: string;
};

type WaffoRefundTicket = {
  id: string;
  subjectId: string;
  status: string;
  refundTicketMerchantExternalId: string;
  versionData?: { requestedAmount?: WaffoMoney | null } | null;
};

type WaffoRefundRecord = {
  id: string;
  paymentId: string;
  ticketId: string;
  status: string;
  refundTicketMerchantExternalId: string;
  amount?: WaffoMoney;
  requestedAmountDetails?: WaffoMoney | null;
  isAmountMismatch?: boolean;
};

const ORDER_FIELDS =
  'id orderMerchantExternalId status currency buyerEmail metadata';
const SUBSCRIPTION_FIELDS =
  'billingPeriod currentPeriodNumber currentPeriodStart currentPeriodEnd canceledAt';

function parseOrderMetadata(value: WaffoMetadata | undefined) {
  if (value == null) return undefined;
  let parsed: unknown;
  try {
    parsed = typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    throw new Error('Invalid Waffo order metadata');
  }
  if (parsed === null) return undefined;
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid Waffo order metadata');
  }
  return parsed as Record<string, unknown>;
}

function date(value?: string): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf())) throw new Error('Invalid Waffo date');
  return parsed;
}

function externalId(value?: string): string {
  if (!value || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) {
    throw new Error('Invalid Waffo merchant order reference');
  }
  return value;
}

function providerId(value: string | undefined, prefix: string): string {
  if (!value?.startsWith(prefix) || !/^[A-Za-z0-9_]+$/.test(value)) {
    throw new Error('Invalid Waffo identifier');
  }
  return value;
}

function usd(currency?: string): string {
  if (currency?.toLowerCase() !== 'usd') {
    throw new Error('Waffo checkout requires USD');
  }
  return 'usd';
}

function minorAmount(value?: string): number {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2}0*)?$/.test(value)) {
    throw new Error('Invalid Waffo USD amount');
  }
  const [major, fraction = ''] = value.split('.');
  const amount =
    Number(major) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  if (!Number.isSafeInteger(amount))
    throw new Error('Invalid Waffo USD amount');
  return amount;
}

function minorMoney(value: WaffoMoney): number {
  usd(value.currency);
  if (
    !/^\d+$/.test(value.amount) ||
    !Number.isSafeInteger(Number(value.amount))
  ) {
    throw new Error('Invalid Waffo minor amount');
  }
  return Number(value.amount);
}

function displayAmount(value: number): string {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Invalid Waffo USD amount');
  }
  return `${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}`;
}

function interval(billingPeriod?: string): PaymentInterval {
  if (billingPeriod === 'monthly') return PaymentInterval.MONTH;
  if (billingPeriod === 'yearly') return PaymentInterval.YEAR;
  throw new Error('Unsupported Waffo billing period');
}

function subscriptionStatus(status?: string): SubscriptionStatus {
  switch (status) {
    case 'active':
    case 'past_due':
      return SubscriptionStatus.ACTIVE;
    case 'canceling':
      return SubscriptionStatus.PENDING_CANCEL;
    case 'canceled':
    case 'closed':
    case 'expired':
      return SubscriptionStatus.CANCELED;
    default:
      throw new Error('Unsupported Waffo subscription status');
  }
}

export class WaffoProvider implements PaymentProvider {
  readonly name = 'waffo';

  constructor(public configs: WaffoConfigs) {}

  async createPayment({
    order,
    beforeCreateSession,
  }: {
    order: PaymentOrder;
    beforeCreateSession?: () => Promise<void>;
  }): Promise<CheckoutSession> {
    const orderNo = externalId(order.orderNo);
    const productId = providerId(order.productId, 'PROD_');
    const amount = order.price?.amount ?? 0;
    const currency = usd(order.price?.currency).toUpperCase();
    const subscription = order.type === PaymentType.SUBSCRIPTION;
    const product = await this.loadProduct({ productId, subscription });
    const price = product?.prices?.find(
      (entry) => entry.currency === currency
    )?.priceInfo;
    if (
      product?.status !== 'active' ||
      !(this.configs.environment === 'test'
        ? product.versions.some((version) => version.isTestVersion)
        : product.hasProdVersion &&
          product.versions.some((version) => version.isProdVersion)) ||
      !price?.taxCategory ||
      minorAmount(price.amount) !== amount ||
      (subscription &&
        (interval(product.billingPeriod) !== order.plan?.interval ||
          (order.plan.intervalCount ?? 1) !== 1))
    ) {
      throw new Error('Waffo product does not match the pricing catalog');
    }
    if (!order.successUrl || new URL(order.successUrl).protocol !== 'https:') {
      throw new Error('Waffo checkout requires an HTTPS return URL');
    }

    const checkoutParams = {
      productId,
      currency,
      buyerEmail: order.customer?.email,
      successUrl: order.successUrl,
      orderMerchantExternalId: orderNo,
      priceSnapshot: {
        amount: displayAmount(amount),
        taxCategory: price.taxCategory,
      },
      ...(subscription ? { withTrial: false } : {}),
      allowPromotionCodes: false,
    };
    await beforeCreateSession?.();
    const result = await this.request<{
      sessionId: string;
      checkoutUrl: string;
      expiresAt: string;
    }>(
      '/v1/actions/checkout/create-session',
      checkoutParams,
      `checkout-${orderNo}`
    );
    const checkoutUrl = new URL(result.checkoutUrl);
    if (
      !result.sessionId ||
      checkoutUrl.protocol !== 'https:' ||
      !CHECKOUT_HOSTS.has(checkoutUrl.hostname) ||
      checkoutUrl.username ||
      checkoutUrl.password ||
      checkoutUrl.port ||
      (this.configs.environment === 'prod' &&
        checkoutUrl.searchParams.get('test') === 'true')
    ) {
      throw new Error('Invalid Waffo checkout response');
    }
    if (this.configs.environment === 'test')
      checkoutUrl.searchParams.set('test', 'true');

    return {
      provider: this.name,
      checkoutParams,
      checkoutInfo: { sessionId: orderNo, checkoutUrl: checkoutUrl.href },
      checkoutResult: {
        ...result,
        ...this.context(),
        productId,
      },
      metadata: { waffoTaxIncluded: false },
    };
  }

  async getPaymentSession({
    sessionId,
  }: {
    sessionId: string;
  }): Promise<PaymentSession> {
    const ref = externalId(sessionId);
    const { onetimeOrders, subscriptionOrders } = await this.graphql<{
      onetimeOrders: WaffoOrder[];
      subscriptionOrders: WaffoOrder[];
    }>(
      `query CheckoutByReference($storeId: String!, $ref: String!) {
      onetimeOrders(storeId: $storeId, filter: { orderMerchantExternalId: { eq: $ref } }, limit: 2) {
        ${ORDER_FIELDS}
      }
      subscriptionOrders(storeId: $storeId, filter: { orderMerchantExternalId: { eq: $ref } }, limit: 2) {
        ${ORDER_FIELDS} ${SUBSCRIPTION_FIELDS}
      }
    }`,
      { storeId: this.configs.storeId, ref }
    );
    const orders = [...onetimeOrders, ...subscriptionOrders];
    const order = orders.find((entry) => entry.orderMerchantExternalId === ref);
    if (orders.length > 1) throw new Error('Ambiguous Waffo order reference');
    if (order && onetimeOrders.includes(order) && order.status === 'canceled') {
      return {
        provider: this.name,
        checkoutSessionId: ref,
        paymentStatus: PaymentStatus.CANCELED,
        metadata: this.context(),
        paymentResult: { status: 'canceled' },
      };
    }
    if (
      !order ||
      (order.status !== 'completed' && order.currentPeriodNumber !== 1)
    ) {
      return {
        provider: this.name,
        checkoutSessionId: ref,
        paymentStatus: PaymentStatus.PROCESSING,
        metadata: this.context(),
      };
    }
    const isSubscription = !!order.billingPeriod;
    const payment = await this.findPayment(
      order.id,
      ref,
      isSubscription ? 1 : undefined
    );
    return this.success(this.orderPayload(order), payment);
  }

  async getPaymentEvent({ req }: { req: Request }): Promise<WaffoPaymentEvent> {
    const payload = await this.readWebhook(req);
    const { eventType, data } = payload;
    if (eventType === 'refund.succeeded' || eventType === 'refund.failed') {
      return this.refundEvent(payload);
    }
    if (eventType === 'order.completed') {
      this.requireCheckoutReference(data);
      if (
        data.orderStatus !== 'completed' ||
        data.paymentStatus !== 'succeeded'
      ) {
        throw new Error('Waffo order does not have a completed payment');
      }
      const price = data.listPrice ?? data;
      const payment = this.paymentInfo(
        data,
        price,
        minorAmount(data.chargedAmount ?? data.amount),
        data.currency,
        data.paymentId,
        data.paymentTimestamp
      );
      return {
        eventType: PaymentEventType.CHECKOUT_SUCCESS,
        eventResult: payload,
        paymentSession: this.success(data, undefined, payment, payload),
      };
    }
    if (
      eventType === 'subscription.activated' ||
      eventType === 'subscription.renewed' ||
      eventType === 'subscription.recovered'
    ) {
      const ref = this.requireCheckoutReference(data);
      const period = data.periodNumber;
      if (
        !Number.isInteger(period) ||
        !period ||
        period < 1 ||
        (eventType === 'subscription.activated' && period !== 1) ||
        (eventType === 'subscription.renewed' && period === 1)
      ) {
        throw new Error('Invalid Waffo payment period');
      }
      const payment = await this.findPayment(data.orderId, ref, period);
      return {
        eventType:
          period === 1
            ? PaymentEventType.CHECKOUT_SUCCESS
            : PaymentEventType.PAYMENT_SUCCESS,
        eventResult: payload,
        paymentSession: this.success(data, payment, undefined, payload),
      };
    }
    if (
      eventType === 'subscription.canceling' ||
      eventType === 'subscription.uncanceled' ||
      eventType === 'subscription.canceled'
    ) {
      this.requireCheckoutReference(data);
      const lifecycle = this.lifecycle(data, payload.timestamp);
      return {
        eventType:
          eventType === 'subscription.canceled'
            ? PaymentEventType.SUBSCRIBE_CANCELED
            : PaymentEventType.SUBSCRIBE_UPDATED,
        eventResult: payload,
        paymentSession: {
          provider: this.name,
          subscriptionId: lifecycle.subscriptionId,
          subscriptionResult: {
            ...this.context(payload),
            status: lifecycle.status,
          },
          metadata: this.lifecycleMetadata(lifecycle, payload),
        },
      };
    }
    throw new WebhookIgnoredError('Unsupported Waffo webhook event');
  }

  async cancelSubscription({
    subscriptionId,
  }: {
    subscriptionId: string;
  }): Promise<PaymentSession> {
    const id = providerId(subscriptionId, 'ORD_');
    const { subscriptionOrder } = await this.graphql<{
      subscriptionOrder: WaffoOrder | null;
    }>(
      `query SubscriptionForCancellation($id: String!) {
        subscriptionOrder(id: $id) { ${ORDER_FIELDS} ${SUBSCRIPTION_FIELDS} store { id } }
      }`,
      { id }
    );
    if (
      !subscriptionOrder ||
      subscriptionOrder.id !== id ||
      subscriptionOrder.store?.id !== this.configs.storeId
    ) {
      throw new Error('Waffo subscription does not belong to this store');
    }
    let status = subscriptionStatus(subscriptionOrder.status);
    if (status === SubscriptionStatus.ACTIVE) {
      const result = await this.request<{ orderId: string; status: string }>(
        '/v1/actions/subscription-order/cancel-order',
        { orderId: id }
      );
      if (result.orderId !== id)
        throw new Error('Unexpected Waffo cancellation result');
      status = subscriptionStatus(result.status);
      if (status === SubscriptionStatus.ACTIVE)
        throw new Error('Waffo subscription was not canceled');
    }
    const timestamp = new Date().toISOString();
    const cancellation = {
      ...this.orderPayload(subscriptionOrder),
      canceledAt: subscriptionOrder.canceledAt ?? timestamp,
      orderStatus:
        status === SubscriptionStatus.PENDING_CANCEL ? 'canceling' : 'canceled',
    };
    return {
      provider: this.name,
      subscriptionId: id,
      subscriptionInfo:
        cancellation.currentPeriodStart && cancellation.currentPeriodEnd
          ? this.subscriptionInfo(cancellation)
          : undefined,
      subscriptionResult: {
        ...this.context(),
        status,
        timestamp,
      },
      metadata: this.lifecycleMetadata(this.lifecycle(cancellation, timestamp)),
    };
  }

  async refundPayment(request: PaymentRefundRequest): Promise<PaymentRefund> {
    const ref = externalId(request.orderNo);
    const paymentId = providerId(request.transactionId, 'PAY_');
    const previous = await this.findRefund(request);
    if (previous) return previous;
    const { ticket } = await this.request<{ ticket: WaffoRefundTicket }>(
      '/v1/actions/refund-ticket/create-ticket',
      {
        paymentId,
        reason: request.reason || 'Full order refund',
        requestedAmount: {
          amount: displayAmount(request.amount),
          currency: usd(request.currency).toUpperCase(),
        },
        refundTicketMerchantExternalId: ref,
      },
      `refund-${ref}`
    );
    if (
      ticket.subjectId !== paymentId ||
      ticket.refundTicketMerchantExternalId !== ref
    ) {
      throw new Error('Unexpected Waffo refund response');
    }
    return {
      refundId: providerId(ticket.id, 'TKT_'),
      status: RefundStatus.PENDING,
      refundResult: { reference: ref, status: ticket.status },
    };
  }

  async getRefund(
    request: PaymentRefundRequest & { refundId?: string }
  ): Promise<PaymentRefund> {
    const refund = await this.findRefund(request);
    return (
      refund ?? {
        refundId: request.refundId,
        status: RefundStatus.PENDING,
        refundResult: { reference: request.orderNo },
      }
    );
  }

  private async loadProduct({
    productId,
    subscription,
  }: {
    productId: string;
    subscription: boolean;
  }): Promise<WaffoProduct | undefined> {
    const productField = subscription
      ? 'subscriptionProducts'
      : 'onetimeProducts';
    const { store } = await this.graphql<{
      store: { id: string; products: WaffoProduct[] } | null;
    }>(
      `query CheckoutProduct($storeId: String!) {
        store(id: $storeId) {
          id
          products: ${productField} {
            id status ${subscription ? 'billingPeriod' : ''}
            hasProdVersion
            versions { isTestVersion isProdVersion }
            prices { currency priceInfo { amount taxCategory } }
          }
        }
      }`,
      { storeId: this.configs.storeId }
    );
    return store?.id === this.configs.storeId
      ? store.products.find((product) => product.id === productId)
      : undefined;
  }

  private async findPayment(
    id: string | undefined,
    ref: string,
    period?: number
  ): Promise<WaffoPayment> {
    const orderId = providerId(id, 'ORD_');
    const orderField =
      period === undefined ? 'onetimeOrder' : 'subscriptionOrder';
    const { order } = await this.graphql<{
      order: (WaffoOrder & { payments: WaffoPayment[] }) | null;
    }>(
      `query ChargeForOrder($id: String!) {
      order: ${orderField}(id: $id) {
        id orderMerchantExternalId store { id }
        payments {
          id orderId orderMerchantExternalId status createdAt periodNumber
          amount { amount currency }
          pspAmountDetails { settlementCurrency settlementAmount }
          snapshotAmountDetails { currency subtotal taxAmount total listTotal discountAmount }
        }
      }
    }`,
      { id: orderId }
    );
    if (
      !order ||
      order.id !== orderId ||
      order.store?.id !== this.configs.storeId ||
      order.orderMerchantExternalId !== ref
    ) {
      throw new Error('Waffo charge order does not match this store');
    }
    const matches = order.payments.filter(
      (payment) =>
        payment.orderId === orderId &&
        payment.orderMerchantExternalId === ref &&
        payment.status === 'succeeded' &&
        (period === undefined || payment.periodNumber === period)
    );
    if (matches.length !== 1)
      throw new Error('Waffo charge is not confirmed for this order period');
    return matches[0];
  }

  private paymentInfo(
    data: WaffoPayload,
    price: WaffoPrice,
    charged: number,
    currency: string | undefined,
    paymentId: string | undefined,
    paidAt?: string
  ): PaymentInfo {
    const normalizedCurrency = usd(currency);
    if (usd(data.currency) !== normalizedCurrency)
      throw new Error('Waffo charge currency mismatch');
    const total = minorAmount(price.total);
    const subtotal = minorAmount(price.subtotal);
    const tax = minorAmount(price.taxAmount);
    if (
      charged <= 0 ||
      charged !== total ||
      subtotal + tax !== total ||
      (price.listTotal !== undefined &&
        minorAmount(price.listTotal) !== total) ||
      (price.discountAmount !== undefined &&
        minorAmount(price.discountAmount) !== 0)
    )
      throw new Error('Waffo charged amount does not match the order price');
    return {
      transactionId: providerId(paymentId, 'PAY_'),
      currency: normalizedCurrency,
      amount:
        parseOrderMetadata(data.orderMetadata)?.waffoTaxIncluded === true
          ? total
          : subtotal,
      paymentCurrency: normalizedCurrency,
      paymentAmount: charged,
      paymentEmail: data.buyerEmail,
      paidAt: date(paidAt),
      subscriptionCycleType: data.periodNumber
        ? data.periodNumber === 1
          ? SubscriptionCycleType.CREATE
          : SubscriptionCycleType.RENEWAL
        : undefined,
    };
  }

  private success(
    data: WaffoPayload,
    payment?: WaffoPayment,
    info?: PaymentInfo,
    event?: WaffoWebhook
  ): PaymentSession {
    const snapshot = payment?.snapshotAmountDetails;
    if (!info && payment?.amount && snapshot) {
      if (
        payment.amount.currency?.toLowerCase() !==
        snapshot.currency?.toLowerCase()
      ) {
        throw new Error('Waffo charge currency mismatch');
      }
      info = this.paymentInfo(
        data,
        snapshot,
        minorMoney(payment.amount),
        payment.amount.currency,
        payment.id,
        payment.createdAt
      );
    }
    if (!info) throw new Error('Waffo charge proof is missing');
    const subscriptionInfo = data.billingPeriod
      ? this.subscriptionInfo(data)
      : undefined;
    return {
      provider: this.name,
      checkoutSessionId: externalId(data.orderMerchantExternalId),
      paymentStatus: PaymentStatus.SUCCESS,
      paymentInfo: info,
      paymentResult: {
        orderId: providerId(data.orderId, 'ORD_'),
        paymentId: info.transactionId,
        settlementCurrency: payment?.pspAmountDetails?.settlementCurrency,
        settlementAmount: payment?.pspAmountDetails?.settlementAmount,
        ...this.context(event),
      },
      subscriptionId: subscriptionInfo?.subscriptionId,
      subscriptionInfo,
      subscriptionResult: subscriptionInfo && {
        orderId: subscriptionInfo.subscriptionId,
        ...this.context(event),
      },
      metadata:
        subscriptionInfo && event
          ? this.lifecycleMetadata(this.lifecycle(data, event.timestamp), event)
          : this.context(event),
    };
  }

  private orderPayload(order: WaffoOrder): WaffoPayload {
    return {
      orderId: order.id,
      orderStatus: order.status,
      orderMerchantExternalId: order.orderMerchantExternalId,
      buyerEmail: order.buyerEmail,
      currency: order.currency,
      orderMetadata: order.metadata,
      billingPeriod: order.billingPeriod,
      periodNumber: order.currentPeriodNumber,
      currentPeriodStart: order.currentPeriodStart,
      currentPeriodEnd: order.currentPeriodEnd,
      canceledAt: order.canceledAt,
    };
  }

  private subscriptionInfo(data: WaffoPayload): SubscriptionInfo {
    const currentPeriodStart = date(data.currentPeriodStart);
    const currentPeriodEnd = date(data.currentPeriodEnd);
    if (
      !currentPeriodStart ||
      !currentPeriodEnd ||
      currentPeriodEnd <= currentPeriodStart
    ) {
      throw new Error('Invalid Waffo subscription period dates');
    }
    const status = subscriptionStatus(data.orderStatus);
    return {
      subscriptionId: providerId(data.orderId, 'ORD_'),
      interval: interval(data.billingPeriod),
      intervalCount: 1,
      currentPeriodStart,
      currentPeriodEnd,
      status,
      canceledAt: date(data.canceledAt),
      canceledEndAt:
        status === SubscriptionStatus.PENDING_CANCEL
          ? currentPeriodEnd
          : undefined,
    };
  }

  private lifecycle(data: WaffoPayload, timestamp: string): WaffoLifecycle {
    const status = subscriptionStatus(data.orderStatus);
    const currentPeriodEnd = date(data.currentPeriodEnd);
    return {
      subscriptionId: providerId(data.orderId, 'ORD_'),
      status,
      canceledAt: date(data.canceledAt),
      canceledEndAt:
        status === SubscriptionStatus.PENDING_CANCEL
          ? currentPeriodEnd
          : undefined,
      timestamp,
    };
  }

  private requireCheckoutReference(data: WaffoPayload): string {
    if (!data.orderMerchantExternalId) {
      throw new WebhookIgnoredError(
        'Waffo webhook is unrelated to a merchant checkout'
      );
    }
    return externalId(data.orderMerchantExternalId);
  }

  private refundEvent(event: WaffoWebhook): WaffoPaymentEvent {
    const { data, eventId } = event;
    const succeeded = event.eventType === 'refund.succeeded';
    if (data.refundStatus !== (succeeded ? 'succeeded' : 'failed')) {
      throw new Error('Invalid Waffo refund status');
    }
    const refunded = data.refundedAmount ?? data.amount;
    return {
      eventType: PaymentEventType.PAYMENT_REFUNDED,
      eventResult: event,
      refund: {
        transactionId: providerId(data.paymentId, 'PAY_'),
        orderNo: data.orderMerchantExternalId,
        refundReference: data.refundTicketMerchantExternalId,
        currency: usd(data.currency),
        originalAmount:
          data.originalChargedAmount === undefined
            ? undefined
            : minorAmount(data.originalChargedAmount),
        refund: {
          refundId: eventId,
          status: succeeded ? RefundStatus.SUCCEEDED : RefundStatus.FAILED,
          amount:
            succeeded && refunded !== undefined
              ? minorAmount(refunded)
              : undefined,
          refundResult: {
            ...this.context(event),
            reference: data.refundTicketMerchantExternalId,
            status: data.refundStatus,
          },
        },
      },
    };
  }

  private async findRefund(
    request: PaymentRefundRequest & { refundId?: string }
  ): Promise<PaymentRefund | undefined> {
    const paymentId = providerId(request.transactionId, 'PAY_');
    const ref = externalId(request.orderNo);
    const currency = usd(request.currency);
    const { refunds, refundTickets } = await this.graphql<{
      refunds: WaffoRefundRecord[];
      refundTickets: WaffoRefundTicket[];
    }>(
      `query RefundForOrder($ref: String!) {
      refunds(filter: { refundTicketMerchantExternalId: { eq: $ref } }) {
        id paymentId ticketId status refundTicketMerchantExternalId
        amount { amount currency }
        requestedAmountDetails { amount currency }
      }
      refundTickets(filter: { refundTicketMerchantExternalId: { eq: $ref } }) {
        id subjectId status refundTicketMerchantExternalId
        versionData { requestedAmount { amount currency } }
      }
    }`,
      { ref }
    );
    const record = refunds.find(
      (refund) =>
        refund.paymentId === paymentId &&
        refund.refundTicketMerchantExternalId === ref &&
        (!request.refundId || request.refundId === refund.ticketId)
    );
    const ticket = refundTickets.find(
      (entry) =>
        entry.refundTicketMerchantExternalId === ref &&
        entry.subjectId === paymentId &&
        (!request.refundId || request.refundId === entry.id)
    );
    for (const requested of [
      record?.requestedAmountDetails,
      ticket?.versionData?.requestedAmount,
    ]) {
      if (
        requested &&
        (usd(requested.currency) !== currency ||
          minorAmount(requested.amount) !== request.amount)
      ) {
        throw new Error('Waffo refund ticket amount must be reconciled');
      }
    }
    if (record?.status === 'succeeded') {
      if (
        record.isAmountMismatch ||
        !record.amount ||
        usd(record.amount.currency) !== currency ||
        minorMoney(record.amount) !== request.amount
      ) {
        throw new Error('Waffo refund amount must be reconciled');
      }
      return {
        refundId: record.id,
        status: RefundStatus.SUCCEEDED,
        amount: request.amount,
        refundResult: { reference: ref, status: record.status },
      };
    }
    if (ticket || record) {
      const failed =
        record?.status === 'failed' ||
        ticket?.status === 'failed' ||
        ticket?.status === 'rejected';
      return {
        refundId: ticket?.id || record?.ticketId,
        status: failed ? RefundStatus.FAILED : RefundStatus.PENDING,
        refundResult: {
          reference: ref,
          status: record?.status ?? ticket?.status,
        },
      };
    }
    if (refunds.length || refundTickets.length)
      throw new Error('Waffo refund reference mismatch');
  }

  private context(event?: WaffoWebhook) {
    return {
      waffoStoreId: this.configs.storeId,
      waffoEnvironment: this.configs.environment,
      eventTimestamp: event?.timestamp,
      waffoEventType: event?.eventType,
      waffoPeriodNumber: event?.data.periodNumber,
    };
  }

  private lifecycleMetadata(lifecycle: WaffoLifecycle, event?: WaffoWebhook) {
    return {
      ...this.context(event),
      eventTimestamp: lifecycle.timestamp,
      waffoStatus: lifecycle.status,
      waffoCanceledAt: lifecycle.canceledAt,
      waffoCanceledEndAt: lifecycle.canceledEndAt,
    };
  }

  private async readWebhook(req: Request): Promise<WaffoWebhook> {
    const signatureHeader = req.headers.get('X-Waffo-Signature');
    const fields = signatureHeader?.split(',').map((part) => part.trim()) ?? [];
    const timestamp =
      fields.find((field) => field.startsWith('t='))?.slice(2) ?? '';
    const signature =
      fields.find((field) => field.startsWith('v1='))?.slice(3) ?? '';
    const raw = await req.text();
    if (
      !/^\d{13}$/.test(timestamp) ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(signature) ||
      Math.abs(Date.now() - Number(timestamp)) > WEBHOOK_TOLERANCE_MS ||
      !verifyWaffoWebhook(
        timestamp,
        raw,
        signature,
        this.configs.webhookPublicKey
      )
    )
      throw new WaffoInvalidWebhookError('Invalid Waffo webhook signature');
    let event: WaffoWebhook | null;
    try {
      event = JSON.parse(raw) as WaffoWebhook | null;
    } catch {
      throw new WaffoInvalidWebhookError('Invalid Waffo webhook body');
    }
    if (
      !event ||
      event.storeId !== this.configs.storeId ||
      event.mode !== this.configs.environment ||
      typeof event.eventId !== 'string' ||
      !event.eventId ||
      typeof event.eventType !== 'string' ||
      !event.eventType ||
      typeof event.timestamp !== 'string' ||
      !Number.isFinite(Date.parse(event.timestamp)) ||
      !event.data ||
      typeof event.data !== 'object' ||
      Array.isArray(event.data)
    )
      throw new WaffoInvalidWebhookError(
        'Waffo webhook context does not match this store'
      );
    return event;
  }

  private graphql<T>(
    query: string,
    variables: Record<string, string>
  ): Promise<T> {
    return this.request<T>('/v1/graphql', { query, variables });
  }

  private async request<T>(
    path: string,
    params: object,
    idempotencyKey?: string
  ): Promise<T> {
    const body = JSON.stringify(params);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = signWaffoRequest(
      path,
      timestamp,
      body,
      this.configs.privateKey
    );
    const response = await fetch(`${API_ORIGIN}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Merchant-Id': this.configs.merchantId,
        'X-Timestamp': timestamp,
        'X-Signature': signature,
        ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
      },
      body,
      // Workerd accepts manual/follow. The status check rejects redirects.
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    if (
      path === '/v1/actions/checkout/create-session' &&
      [400, 401, 403, 422].includes(response.status)
    )
      throw new WaffoCheckoutRejected('Checkout session rejected');
    if (!response.ok)
      throw new Error(`Waffo API request failed (${response.status})`);
    const payload = (await response.json()) as {
      data?: T;
      errors?: unknown[];
    } | null;
    if (!payload?.data || payload.errors?.length)
      throw new Error('Waffo API returned an error');
    return payload.data;
  }
}
