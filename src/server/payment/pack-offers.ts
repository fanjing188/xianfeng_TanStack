import { capabilities } from '@/product/capabilities';

import { AtomicGuardError } from '@/core/db/atomic';
import {
  checkoutCreditTerms,
  listPricingProducts,
  type PricingProduct,
} from '@/config/pricing';
import { listWaffoCheckoutProductIds } from '@/config/waffo';
import { getAllConfigs } from '@/modules/config/service';
import {
  activePackPromo,
  getDynamicPackOffer,
  isPackPromoProduct,
} from '@/modules/payment/pack-promos';
import type { PackOffer, PublicBonusQuote } from '@/lib/pack-promo';

export async function listPackOffers(): Promise<PackOffer[]> {
  const configs = await getAllConfigs();
  const now = Date.now();
  const waffoProducts = listWaffoCheckoutProductIds(configs);
  const promo =
    capabilities.credits && waffoProducts.length > 0
      ? await activePackPromo(now)
      : undefined;
  return listPricingProducts().flatMap<PackOffer>((product) => {
    if (product.kind) return [];
    const { purchaseBonus } = checkoutCreditTerms(product, now);
    if (purchaseBonus) {
      const {
        campaignId,
        bonusCredits,
        totalCredits,
        endsAt,
        creditsValidDays,
      } = purchaseBonus;
      return [
        {
          productId: product.productId,
          campaignId,
          bonusCredits,
          totalCredits,
          endsAt,
          creditsValidDays,
        },
      ];
    }
    const offer =
      promo && waffoProducts.includes(product.productId)
        ? getDynamicPackOffer(product, promo, now)
        : undefined;
    return offer ? [offer] : [];
  });
}

export async function resolvePackCheckoutTerms(
  product: PricingProduct,
  provider: string,
  regularAccount: boolean,
  quote?: PublicBonusQuote
) {
  const now = Date.now();
  const staticTerms = checkoutCreditTerms(product, now);
  const promo =
    !staticTerms.purchaseBonus &&
    capabilities.credits &&
    regularAccount &&
    provider === 'waffo' &&
    isPackPromoProduct(product)
      ? await activePackPromo(now)
      : undefined;
  const dynamic = promo && getDynamicPackOffer(product, promo, now);
  const terms =
    dynamic && promo
      ? {
          credits: dynamic.totalCredits,
          creditsValidDays: product.creditsValidDays,
          purchaseBonus: {
            campaignId: dynamic.campaignId,
            startsAt: promo.start,
            endsAt: dynamic.endsAt,
            bonusCredits: dynamic.bonusCredits,
            baseCredits: product.credits,
            totalCredits: dynamic.totalCredits,
            creditsValidDays: dynamic.creditsValidDays,
          },
          packPromo: { id: promo.id, revision: promo.revision },
        }
      : staticTerms;
  // Existing clients can omit the quote. A client that presented one requires
  // the buyer's confirmation again if its displayed terms changed.
  const current = terms.purchaseBonus;
  if (
    quote &&
    (!current ||
      quote.campaignId !== current.campaignId ||
      quote.bonusCredits !== current.bonusCredits ||
      quote.totalCredits !== current.totalCredits ||
      quote.endsAt !== current.endsAt)
  )
    throw new AtomicGuardError('offer_changed');
  return terms;
}

export function isPackOfferChanged(error: unknown) {
  return error instanceof AtomicGuardError && error.message === 'offer_changed';
}
