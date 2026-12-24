import assert from 'node:assert/strict';
import {
  createHash,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import { test } from 'node:test';

import {
  PaymentEventType,
  PaymentInterval,
  PaymentType,
  RefundStatus,
  SubscriptionCycleType,
  SubscriptionStatus,
} from '../src/core/payment/types';
import { WaffoProvider } from '../src/core/payment/waffo';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const merchant = new WaffoProvider({
  merchantId: 'MER_test',
  storeId: 'STO_test',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  webhookPublicKey: publicKey
    .export({ type: 'spki', format: 'pem' })
    .toString(),
  environment: 'test',
});

function signedWebhook(
  eventType: string,
  data: object,
  options: {
    storeId?: string;
    environment?: string;
    ageMs?: number;
    tamper?: boolean;
  } = {}
) {
  const timestamp = Date.now() - (options.ageMs ?? 0);
  const raw = JSON.stringify({
    eventType,
    eventId: 'EVT_test',
    storeId: options.storeId ?? 'STO_test',
    mode: options.environment ?? 'test',
    timestamp: new Date(timestamp).toISOString(),
    data,
  });
  const signature = sign(
    'sha256',
    Buffer.from(`${timestamp}.${raw}`),
    privateKey
  ).toString('base64');
  return new Request('https://shop.example/api/payment/notify/waffo', {
    method: 'POST',
    body: options.tamper ? `${raw}\n` : raw,
    headers: { 'X-Waffo-Signature': `t=${timestamp},v1=${signature}` },
  });
}

const validOrder = {
  orderId: 'ORD_waffo',
  orderMerchantExternalId: 'ORD_local',
  orderStatus: 'completed',
  paymentId: 'PAY_test',
  paymentStatus: 'succeeded',
  currency: 'USD',
  chargedAmount: '10.80',
  listPrice: {
    subtotal: '10.00',
    taxAmount: '0.80',
    total: '10.80',
    listTotal: '10.80',
    discountAmount: '0.00',
  },
};

const keyVariants = [
  ['PEM PKCS8/SPKI', 'pkcs8', 'spki', 'pem'],
  ['PEM PKCS1', 'pkcs1', 'pkcs1', 'pem'],
  ['bare DER with whitespace', 'pkcs8', 'spki', 'der'],
] as const;

function encodedKey(
  key: KeyObject,
  type: 'pkcs1' | 'pkcs8' | 'spki',
  format: 'pem' | 'der'
) {
  if (format === 'pem')
    return key.export({ type, format }).toString().replace(/\n/g, '\\n');
  return (
    ' ' +
    key
      .export({ type, format })
      .toString('base64')
      .match(/.{1,53}/g)!
      .join(' \\n\n') +
    ' '
  );
}

for (const [name, privateType, publicType, format] of keyVariants) {
  const merchant = new WaffoProvider({
    merchantId: 'MER_test',
    storeId: 'STO_test',
    environment: 'test',
    privateKey: encodedKey(privateKey, privateType, format),
    webhookPublicKey: encodedKey(publicKey, publicType, format),
  });
  test(`Waffo verifies the original HTTP body, store, environment and retry window (${name})`, async () => {
    const accepted = await merchant.getPaymentEvent({
      req: signedWebhook('order.completed', validOrder, { ageMs: 35 * 60_000 }),
    });
    assert.equal(accepted.eventType, PaymentEventType.CHECKOUT_SUCCESS);
    assert.equal(accepted.paymentSession?.checkoutSessionId, 'ORD_local');
    assert.equal(accepted.paymentSession?.paymentInfo?.amount, 1000);
    assert.equal(accepted.paymentSession?.paymentInfo?.paymentAmount, 1080);
    for (const options of [
      { storeId: 'STO_other' },
      { environment: 'prod' },
      { ageMs: 46 * 60_000 },
      { tamper: true },
    ]) {
      await assert.rejects(
        merchant.getPaymentEvent({
          req: signedWebhook('order.completed', validOrder, options),
        }),
        { invalidWaffoWebhook: true }
      );
    }
    const tampered = signedWebhook('order.completed', validOrder);
    const header = tampered.headers.get('X-Waffo-Signature')!;
    tampered.headers.set(
      'X-Waffo-Signature',
      header.replace(/v1=./, (s) => (s === 'v1=A' ? 'v1=B' : 'v1=A'))
    );
    await assert.rejects(merchant.getPaymentEvent({ req: tampered }), {
      invalidWaffoWebhook: true,
    });
    await assert.rejects(
      merchant.getPaymentEvent({
        req: signedWebhook('order.completed', {
          ...validOrder,
          chargedAmount: '1.00',
        }),
      }),
      /charged amount/
    );
  });

  test(`Waffo checkout verifies catalog and signs the locked server-side price (${name})`, async (t) => {
    const calls = t.mock.method(
      globalThis,
      'fetch',
      async (input: RequestInfo | URL, options?: RequestInit) => {
        const path = new URL(String(input)).pathname;
        const body = String(options?.body);
        const headers = new Headers(options?.headers);
        const canonical = `POST\n${path}\n${headers.get('X-Timestamp')}\n${createHash('sha256').update(body).digest('base64')}`;
        assert.ok(
          verify(
            'sha256',
            Buffer.from(canonical),
            publicKey,
            Buffer.from(headers.get('X-Signature')!, 'base64')
          )
        );
        if (path === '/v1/graphql') {
          return Response.json({
            data: {
              store: {
                id: 'STO_test',
                products: [
                  {
                    id: 'PROD_recurring',
                    status: 'active',
                    billingPeriod: 'monthly',
                    hasProdVersion: false,
                    versions: [{ isTestVersion: true, isProdVersion: false }],
                    prices: [
                      {
                        currency: 'USD',
                        priceInfo: {
                          amount: '10.00',
                          taxCategory: 'saas',
                        },
                      },
                    ],
                  },
                ],
              },
            },
          });
        }
        assert.equal(path, '/v1/actions/checkout/create-session');
        assert.equal(headers.get('X-Idempotency-Key'), 'checkout-ORD_local');
        const params = JSON.parse(body);
        assert.deepEqual(params.priceSnapshot, {
          amount: '10.00',
          taxCategory: 'saas',
        });
        assert.equal(params.allowPromotionCodes, false);
        assert.equal(params.withTrial, false);
        return Response.json({
          data: {
            sessionId: 'cs_remote',
            checkoutUrl: 'https://checkout.waffo.ai/shop/checkout/cs_remote',
          },
        });
      }
    );
    const order = {
      productId: 'PROD_recurring',
      orderNo: 'ORD_local',
      type: PaymentType.SUBSCRIPTION,
      price: { currency: 'usd', amount: 1000 },
      successUrl: 'https://shop.example/api/payment/callback',
      plan: { name: 'Paid plan', interval: PaymentInterval.MONTH },
    };
    const result = await merchant.createPayment({ order });
    assert.equal(result.checkoutInfo.sessionId, 'ORD_local');
    assert.equal(
      new URL(result.checkoutInfo.checkoutUrl).searchParams.get('test'),
      'true'
    );
    await assert.rejects(
      merchant.createPayment({
        order: { ...order, price: { currency: 'usd', amount: 999 } },
      }),
      /pricing catalog/
    );
    assert.equal(calls.mock.callCount(), 3);
  });
}

test('Waffo correlates recovered renewals to the successful charge for their exact period', async (t) => {
  const payment = {
    id: 'PAY_second',
    orderId: 'ORD_waffo',
    orderMerchantExternalId: 'ORD_local',
    status: 'succeeded',
    periodNumber: 2,
    amount: { amount: '1080', currency: 'USD' },
    pspAmountDetails: {
      settlementCurrency: 'HKD',
      settlementAmount: '84.22',
    },
    snapshotAmountDetails: { ...validOrder.listPrice, currency: 'USD' },
  };
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      data: {
        order: {
          id: 'ORD_waffo',
          store: { id: 'STO_test' },
          orderMerchantExternalId: 'ORD_local',
          payments: [payment, { ...payment, id: 'PAY_first', periodNumber: 1 }],
        },
      },
    })
  );
  const result = await merchant.getPaymentEvent({
    req: signedWebhook('subscription.recovered', {
      orderId: 'ORD_waffo',
      orderMerchantExternalId: 'ORD_local',
      orderStatus: 'active',
      currency: 'USD',
      periodNumber: 2,
      billingPeriod: 'monthly',
      currentPeriodStart: '2026-09-10',
      currentPeriodEnd: '2026-10-10',
    }),
  });
  assert.equal(result.eventType, PaymentEventType.PAYMENT_SUCCESS);
  assert.equal(result.paymentSession?.paymentInfo?.transactionId, 'PAY_second');
  assert.equal(
    result.paymentSession?.paymentInfo?.subscriptionCycleType,
    SubscriptionCycleType.RENEWAL
  );
  assert.equal(result.paymentSession?.paymentResult.settlementAmount, '84.22');
  assert.equal(
    result.paymentSession?.metadata.waffoStatus,
    SubscriptionStatus.ACTIVE
  );
});

test('Waffo finds an existing refund by its reference before submitting another request', async (t) => {
  let actualAmount = { amount: '1080', currency: 'USD' };
  const fetchMock = t.mock.method(
    globalThis,
    'fetch',
    async (input: RequestInfo | URL) => {
      assert.equal(new URL(String(input)).pathname, '/v1/graphql');
      return Response.json({
        data: {
          refunds: [
            {
              id: 'REF_test',
              paymentId: 'PAY_test',
              ticketId: 'TKT_test',
              refundTicketMerchantExternalId: 'ORD_local',
              status: 'succeeded',
              amount: actualAmount,
              requestedAmountDetails: { amount: '10.80', currency: 'USD' },
            },
          ],
          refundTickets: [],
        },
      });
    }
  );
  const request = {
    orderNo: 'ORD_local',
    transactionId: 'PAY_test',
    amount: 1080,
    currency: 'usd',
  };
  assert.equal(
    (await merchant.refundPayment(request)).status,
    RefundStatus.SUCCEEDED
  );
  await assert.rejects(
    merchant.getRefund({ ...request, amount: 1081 }),
    /ticket amount must be reconciled/
  );
  actualAmount = { amount: '1079', currency: 'USD' };
  await assert.rejects(
    merchant.getRefund(request),
    /refund amount must be reconciled/
  );
  actualAmount = { amount: '1080', currency: 'HKD' };
  await assert.rejects(merchant.getRefund(request), /requires USD/);
  assert.equal(fetchMock.mock.callCount(), 4);
});

test('Waffo checkout rejects redirects without forwarding its signature', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      assert.equal(url, 'https://api.waffo.ai/v1/graphql');
      assert.equal(init.redirect, 'manual');
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://other.example.com/' },
      });
    }
  );
  await assert.rejects(
    merchant.createPayment({
      order: {
        productId: 'PROD_recurring',
        orderNo: 'ORD_local',
        type: PaymentType.SUBSCRIPTION,
        price: { currency: 'usd', amount: 1000 },
        successUrl: 'https://shop.example/api/payment/callback',
        plan: { name: 'Paid plan', interval: PaymentInterval.MONTH },
      },
    }),
    /Waffo API request failed \(302\)/
  );
  assert.equal(fetch.mock.callCount(), 1);
});

test('Waffo matches pending refund tickets by subject and display amount', async (t) => {
  const ticket = {
    id: 'TKT_test',
    subjectId: 'PAY_test',
    refundTicketMerchantExternalId: 'ORD_local',
    status: 'processing',
    versionData: { requestedAmount: { amount: '10.80', currency: 'USD' } },
  };
  const calls = t.mock.method(
    globalThis,
    'fetch',
    async (url: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(new URL(String(url)).pathname, '/v1/graphql');
      const { query } = JSON.parse(String(init?.body));
      assert.match(query, /id subjectId status refundTicketMerchantExternalId/);
      assert.doesNotMatch(query, /\bisAmountMismatch\b/);
      return Response.json({ data: { refunds: [], refundTickets: [ticket] } });
    }
  );
  const request = {
    orderNo: 'ORD_local',
    transactionId: 'PAY_test',
    amount: 1080,
    currency: 'usd',
  };
  const pending = await merchant.refundPayment(request);
  assert.equal(pending.status, RefundStatus.PENDING);
  assert.equal(pending.refundId, ticket.id);
  await assert.rejects(
    merchant.getRefund({ ...request, amount: 1081 }),
    /ticket amount must be reconciled/
  );
  await assert.rejects(
    merchant.getRefund({ ...request, transactionId: 'PAY_different' }),
    /reference mismatch/
  );
  assert.equal(calls.mock.callCount(), 3);
});
