import { trafficPages } from '@/product/traffic';

import { trafficSourceHost, trafficUtmSource } from './traffic-attribution';
import type { TrafficRange } from './traffic-types';

export const PAYMENT_ATTRIBUTION_KEY = 'paymentAttributionV2';
const publicPaths = new Set<string>(trafficPages);
const channels = {
  paid: [
    'cpc',
    'ppc',
    'cpm',
    'paid',
    'paid_search',
    'paid_social',
    'display',
    'retargeting',
  ],
  organic: ['organic', 'organic_search', 'seo'],
  social: ['social', 'social_media', 'organic_social'],
  email: ['email', 'newsletter'],
  affiliate: ['affiliate'],
  referral: ['referral', 'partner'],
} as const;

type PaymentChannel = keyof typeof channels | 'other_utm' | 'unattributed';
type ChannelEvidence = 'landing' | 'signup' | 'none';
interface Channel {
  channel: PaymentChannel;
  utmSource: string | null;
  utmMedium: string | null;
}
export interface PaymentLanding extends Channel {
  path: string;
}

function classifyChannel(
  source: string | null,
  medium: string | null,
  hasExternalReferrer: boolean
): Channel {
  const normalizedMedium = medium?.trim().toLowerCase();
  const match = Object.entries(channels).find(([, values]) =>
    (values as readonly string[]).includes(normalizedMedium ?? '')
  );
  return {
    channel: match
      ? (match[0] as keyof typeof channels)
      : source?.trim() || normalizedMedium
        ? 'other_utm'
        : hasExternalReferrer
          ? 'referral'
          : 'unattributed',
    utmSource: trafficUtmSource(source) || null,
    utmMedium: match ? normalizedMedium! : null,
  };
}

export function isPaymentLandingPath(path: string) {
  return publicPaths.has(path);
}

function publicLandingPath(path: string) {
  if (path.includes('//')) return;
  const normalized =
    path.replace(/^\/(?:en|zh)(?=\/|$)/, '').replace(/\/$/, '') || '/';
  return isPaymentLandingPath(normalized) ? normalized : undefined;
}

export function getPaymentLanding(
  request: Request,
  response: Response,
  ownHost: string
): PaymentLanding | undefined {
  const { headers } = request;
  const url = new URL(request.url);
  const path = publicLandingPath(url.pathname);
  const mode = headers.get('sec-fetch-mode');
  const dest = headers.get('sec-fetch-dest');
  const site = headers.get('sec-fetch-site');
  if (
    !path ||
    request.method !== 'GET' ||
    response.status !== 200 ||
    !response.headers
      .get('content-type')
      ?.toLowerCase()
      .startsWith('text/html') ||
    !headers.get('accept')?.toLowerCase().includes('text/html') ||
    (mode && mode !== 'navigate') ||
    (dest && dest !== 'document') ||
    site === 'same-origin' ||
    site === 'same-site' ||
    /prefetch|prerender/i.test(
      `${headers.get('sec-purpose')} ${headers.get('purpose')}`
    )
  )
    return;

  const referrer = headers.get('referer');
  const external = trafficSourceHost(referrer, null, [url.hostname, ownHost]);
  // A present but untrusted/internal referrer is not landing evidence.
  if (referrer && !external) return;
  return {
    path,
    ...classifyChannel(
      url.searchParams.get('utm_source'),
      url.searchParams.get('utm_medium'),
      !!external
    ),
  };
}

export function validatedLanding(input: unknown): PaymentLanding | undefined {
  if (!input || typeof input !== 'object') return;
  const { path, channel, utmSource, utmMedium } = input as Record<
    string,
    unknown
  >;
  if (typeof path !== 'string' || !isPaymentLandingPath(path)) return;
  const source =
    typeof utmSource === 'string' ? trafficUtmSource(utmSource) || null : null;
  const medium = typeof utmMedium === 'string' ? utmMedium : null;
  const normalized = classifyChannel(source, medium, channel === 'referral');
  if (channel === 'other_utm' && normalized.channel === 'unattributed')
    normalized.channel = channel;
  if (
    channel !== normalized.channel ||
    utmMedium !== normalized.utmMedium ||
    utmSource !== normalized.utmSource
  )
    return;
  return { path, ...normalized };
}

export function paymentLandingFields(candidate: PaymentLanding | undefined) {
  const landing = validatedLanding(candidate);
  return landing ? { [PAYMENT_ATTRIBUTION_KEY]: landing } : {};
}

function readCheckoutInfo(checkoutInfo: string | null) {
  if (!checkoutInfo) return;
  try {
    return JSON.parse(checkoutInfo) as {
      [PAYMENT_ATTRIBUTION_KEY]?: unknown;
      waffo?: { environment?: string };
    } | null;
  } catch {
    return undefined;
  }
}

/** A null result identifies a known test order. */
export function paymentCheckoutEvidence(
  provider: string,
  value: string | null
) {
  const checkoutInfo = readCheckoutInfo(value);
  if (provider === 'waffo' && checkoutInfo?.waffo?.environment === 'test')
    return null;
  return { landing: validatedLanding(checkoutInfo?.[PAYMENT_ATTRIBUTION_KEY]) };
}

export const PAYMENT_SETTLED_STATUSES = ['paid', 'refunding', 'refunded'];

export interface PaymentAttributionOrder {
  status: string;
  createdAt: Date;
  paidAt: Date | null;
  refundedAt: Date | null;
  currency: string;
  amount: number;
  paymentCurrency: string | null;
  paymentAmount: number | null;
  refundAmount: number | null;
  paymentType: string | null;
  paymentInterval: string | null;
  paymentProvider: string;
  checkoutInfo: string | null;
  signupSource: string | null;
  signupMedium: string | null;
  signupReferrer: string | null;
}

export interface PaymentRevenue {
  /** ISO currency code in lowercase, null when unavailable. Amounts are minor units. */
  currency: string | null;
  paidOrders: number;
  refundOrders: number;
  gross: number | null;
  refunded: number | null;
  net: number | null;
}

const periodicIntervals = ['day', 'week', 'month', 'year'] as const;
type BillingCycle = (typeof periodicIntervals)[number] | 'one-time' | 'unknown';

function billingCycle({
  paymentType,
  paymentInterval,
}: PaymentAttributionOrder): BillingCycle {
  if (paymentType === 'one-time') return 'one-time';
  return (
    periodicIntervals.find((interval) => interval === paymentInterval) ??
    'unknown'
  );
}

function inPaymentWindow(at: Date | null, from: Date, to: Date) {
  return at !== null && at >= from && at < to;
}

export function summarizePaymentAttribution(
  range: TrafficRange,
  from: Date,
  to: Date,
  orders: Iterable<PaymentAttributionOrder>,
  ownHosts: string[] = []
) {
  const totals = new Map<string, PaymentRevenue>();
  const byLanding = new Map<string, PaymentRevenue & { path: string | null }>();
  const byChannel = new Map<
    string,
    PaymentRevenue & Channel & { evidence: ChannelEvidence }
  >();
  const byCycle = new Map<
    string,
    PaymentRevenue & {
      cycle: BillingCycle;
      renewals: number;
      checkoutSamples: number;
      totalCheckoutMs: number;
    }
  >();
  for (const order of orders) {
    const amounts = paymentAmounts(order, from, to);
    if (!amounts) continue;
    const evidenceAtCheckout = paymentCheckoutEvidence(
      order.paymentProvider,
      order.checkoutInfo
    );
    if (!evidenceAtCheckout) continue;
    const { landing } = evidenceAtCheckout;
    const path = landing?.path ?? null;
    const { channel, utmSource, utmMedium } =
      landing ??
      classifyChannel(
        order.signupSource,
        order.signupMedium,
        !!trafficSourceHost(order.signupReferrer, null, ownHosts)
      );
    const evidence = landing
      ? 'landing'
      : channel === 'unattributed'
        ? 'none'
        : 'signup';
    aggregate(totals, [amounts.currency], amounts);
    aggregate(byLanding, [path, amounts.currency], { ...amounts, path });
    aggregate(
      byChannel,
      [channel, utmSource, utmMedium, evidence, amounts.currency],
      {
        ...amounts,
        channel,
        utmSource,
        utmMedium,
        evidence,
      }
    );
    const cycle = billingCycle(order);
    const renewal = order.paymentType === 'renew';
    const elapsed =
      amounts.paidOrders && !renewal && order.paidAt
        ? order.paidAt.getTime() - order.createdAt.getTime()
        : NaN;
    const usableLatency = Number.isFinite(elapsed) && elapsed >= 0;
    aggregate(
      byCycle,
      [cycle, amounts.currency],
      {
        ...amounts,
        cycle,
        renewals: renewal ? amounts.paidOrders : 0,
        checkoutSamples: usableLatency ? 1 : 0,
        totalCheckoutMs: usableLatency ? elapsed : 0,
      },
      (row, value) => {
        row.renewals += value.renewals;
        row.checkoutSamples += value.checkoutSamples;
        row.totalCheckoutMs += value.totalCheckoutMs;
      }
    );
  }
  return {
    range,
    from: from.toISOString(),
    to: to.toISOString(),
    totals: sortedPayments(totals),
    byLanding: sortedPayments(byLanding),
    byChannel: sortedPayments(byChannel),
    byCycle: sortedPayments(byCycle).map(({ totalCheckoutMs, ...row }) => ({
      ...row,
      meanCheckoutToPaidMs: row.checkoutSamples
        ? totalCheckoutMs / row.checkoutSamples
        : null,
    })),
  };
}

export type PaymentAttributionReport = ReturnType<
  typeof summarizePaymentAttribution
>;

function aggregate<T extends PaymentRevenue>(
  map: Map<string, T>,
  bucket: (string | null)[],
  value: T,
  addExtras?: (row: T, value: T) => void
) {
  const key = bucket.map((part) => part ?? '').join('\0');
  const row = map.get(key);
  if (row) {
    addPaymentRevenue(row, value);
    addExtras?.(row, value);
  } else map.set(key, value);
}

function sortedPayments<T>(map: Map<string, T>) {
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, row]) => row);
}

function paymentAmounts(
  order: PaymentAttributionOrder,
  from: Date,
  to: Date
): PaymentRevenue | null {
  if (!PAYMENT_SETTLED_STATUSES.includes(order.status)) return null;
  const paid = inPaymentWindow(order.paidAt, from, to);
  const refundAmount = order.refundAmount ?? 0;
  const refund =
    order.status === 'refunded' &&
    inPaymentWindow(order.refundedAt, from, to) &&
    refundAmount > 0;
  if (!paid && !refund) return null;
  const code = (
    order.paymentCurrency?.trim() || order.currency.trim()
  ).toLowerCase();
  const currency = /^[a-z]{3}$/.test(code) ? code : null;
  const gross = paid ? (order.paymentAmount ?? order.amount) : 0;
  const refunded = refund ? refundAmount : 0;
  return {
    currency,
    paidOrders: paid ? 1 : 0,
    refundOrders: refund ? 1 : 0,
    gross: currency ? gross : null,
    refunded: currency ? refunded : null,
    net: currency ? gross - refunded : null,
  };
}

function addPaymentRevenue(row: PaymentRevenue, amounts: PaymentRevenue) {
  row.paidOrders += amounts.paidOrders;
  row.refundOrders += amounts.refundOrders;
  if (row.gross !== null && amounts.gross !== null) row.gross += amounts.gross;
  if (row.refunded !== null && amounts.refunded !== null)
    row.refunded += amounts.refunded;
  if (row.net !== null && amounts.net !== null) row.net += amounts.net;
}
