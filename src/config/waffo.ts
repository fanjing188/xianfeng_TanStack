import { PaymentInterval, PaymentType } from '@/core/payment/types';
import { getPricingProduct, listPricingProducts } from '@/config/pricing';

export function getWaffoCredentials(configs: Record<string, string>) {
  const environment = configs.waffo_environment;
  const merchantId = configs.waffo_merchant_id?.trim();
  const storeId = configs.waffo_store_id?.trim();
  const privateKey = configs.waffo_private_key?.trim();
  const webhookPublicKey = configs.waffo_webhook_public_key?.trim();

  if (
    (environment !== 'test' && environment !== 'prod') ||
    !merchantId ||
    !storeId ||
    !privateKey ||
    !webhookPublicKey
  ) {
    return undefined;
  }

  return {
    environment,
    merchantId,
    storeId,
    privateKey,
    webhookPublicKey,
  } as const;
}

function getProductMapping(
  configs: Record<string, string>
): Record<string, unknown> {
  try {
    const mapping: unknown = JSON.parse(
      configs.waffo_product_ids_mapping || '{}'
    );
    if (mapping && typeof mapping === 'object' && !Array.isArray(mapping)) {
      return mapping as Record<string, unknown>;
    }
  } catch {
    // An invalid mapping makes Waffo unavailable for checkout.
  }
  return {};
}

function resolveProductId(mapping: Record<string, unknown>, productId: string) {
  if (!Object.hasOwn(mapping, productId)) return undefined;
  const remoteId = mapping[productId];
  if (typeof remoteId !== 'string' || !/^PROD_[A-Za-z0-9]+$/.test(remoteId)) {
    return undefined;
  }

  const product = getPricingProduct(productId);
  if (
    !product ||
    product.productId !== productId ||
    product.kind ||
    product.currency.toLowerCase() !== 'usd'
  ) {
    return undefined;
  }
  if (
    !Number.isSafeInteger(product.priceInCents) ||
    product.priceInCents <= 0
  ) {
    return undefined;
  }
  if (product.type === PaymentType.ONE_TIME) return remoteId;
  if (
    product.type === PaymentType.SUBSCRIPTION &&
    product.plan?.intervalCount === 1 &&
    (product.plan.interval === PaymentInterval.MONTH ||
      product.plan.interval === PaymentInterval.YEAR)
  ) {
    return remoteId;
  }
  return undefined;
}

export function getWaffoProductId(
  configs: Record<string, string>,
  productId: string
) {
  return resolveProductId(getProductMapping(configs), productId);
}

export function listWaffoCheckoutProductIds(configs: Record<string, string>) {
  if (configs.waffo_enabled !== 'true' || !getWaffoCredentials(configs))
    return [];
  const mapping = getProductMapping(configs);
  return listPricingProducts()
    .map((product) => product.productId)
    .filter((productId) => resolveProductId(mapping, productId));
}
