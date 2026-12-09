export const GUEST_POST_PAYMENT_PROVIDERS = [
  'stripe',
  'creem',
  'paypal',
  'alipay',
  'wechat',
] as const;

export const PAYMENT_PROVIDERS = [
  ...GUEST_POST_PAYMENT_PROVIDERS,
  'waffo',
] as const;

export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];
