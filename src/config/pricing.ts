/**
 * Authoritative pricing catalog.
 *
 * The checkout API uses this as the SOURCE OF TRUTH for price/credits/duration.
 * Any price, credits, or plan info sent by the client is IGNORED — only the
 * product_id is honored, and everything else is looked up here.
 *
 * To change pricing, edit src/product/pricing.ts and redeploy. Admin UI cannot alter prices.
 */

import { productPricing } from '@/product/pricing';
import { z } from 'zod';

import { PaymentInterval, PaymentType } from '@/core/payment/types';

export type PricingPlanInfo = {
  name: string;
  interval: PaymentInterval;
  intervalCount: number;
};

const purchaseBonusSchema = z.object({
  campaignId: z.string().trim().min(1).max(100),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  bonusCredits: z.number().int().positive().max(2_147_483_647),
});

export type PurchaseBonusSnapshot = z.infer<typeof purchaseBonusSchema> & {
  baseCredits: number;
  totalCredits: number;
  creditsValidDays: number | null;
};

export type PricingProduct = {
  listed?: boolean;
  productId: string;
  productName: string;
  planName: string;
  description: string;
  type: PaymentType;
  priceInCents: number;
  currency: string;
  /**
   * Price in fen for CNY-only providers (Alipay, WeChat Pay) when `currency`
   * isn't CNY. Without it those providers refuse the product — the amount is
   * never reused across currencies.
   */
  cnyPriceInCents?: number;
  credits: number;
  creditsValidDays?: number;
  purchaseBonus?: z.infer<typeof purchaseBonusSchema>;
  plan?: PricingPlanInfo;
  /**
   * 'guest_post': a guest post package. Sold only through
   * /api/guest-posts/$id/checkout (tied to an approved submission); the
   * generic checkout refuses it.
   */
  kind?: 'guest_post';
  /** Guest post packages: most external links the article may contain. */
  maxLinks?: number;
};

export const pricingCatalog = productPricing;

export function getPricingProduct(productId: string): PricingProduct | null {
  if (!productId) return null;
  return pricingCatalog[productId] ?? null;
}

export function listPricingProducts(): PricingProduct[] {
  return Object.values(pricingCatalog);
}

export function isListedProduct(product: PricingProduct) {
  return product.listed === true && product.kind !== 'guest_post';
}

/** Send only display fields to the browser. Bonus eligibility is evaluated separately. */
export function listPublicPricing(products = listPricingProducts()) {
  return products
    .filter(isListedProduct)
    .map(
      ({
        productId,
        productName,
        description,
        priceInCents,
        currency,
        cnyPriceInCents,
        credits,
        plan,
      }) => ({
        productId,
        productName,
        description,
        priceInCents,
        currency,
        credits,
        cnyPriceInCents:
          cnyPriceInCents && cnyPriceInCents > 0 ? cnyPriceInCents : undefined,
        plan: plan && {
          name: plan.name,
          interval: plan.interval,
          intervalCount: plan.intervalCount,
        },
      })
    );
}

export type PublicPricingProduct = ReturnType<typeof listPublicPricing>[number];

export function listGuestPostPackages(): PricingProduct[] {
  return listPricingProducts().filter((p) => p.kind === 'guest_post');
}

export function checkoutCreditTerms(
  product: PricingProduct,
  now = Date.now()
): {
  credits: number;
  creditsValidDays?: number;
  purchaseBonus?: PurchaseBonusSnapshot;
} {
  const base = {
    credits: product.credits,
    creditsValidDays: product.creditsValidDays,
  };
  if (!product.purchaseBonus) return base;

  const rule = purchaseBonusSchema.parse(product.purchaseBonus);
  const start = Date.parse(rule.startsAt);
  const end = Date.parse(rule.endsAt);
  const totalCredits = product.credits + rule.bonusCredits;
  if (
    product.type !== PaymentType.ONE_TIME ||
    product.kind === 'guest_post' ||
    !Number.isInteger(product.credits) ||
    product.credits <= 0 ||
    start >= end ||
    totalCredits > 2_147_483_647
  )
    throw new Error('Invalid purchase bonus for catalog product');
  if (now < start || now >= end) return base;

  const purchaseBonus: PurchaseBonusSnapshot = {
    ...rule,
    baseCredits: product.credits,
    totalCredits,
    creditsValidDays: product.creditsValidDays ?? null,
  };
  return { ...base, credits: totalCredits, purchaseBonus };
}
