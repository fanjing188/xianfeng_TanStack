import { authChannels } from '@/core/auth/providers';
import { listWaffoCheckoutProductIds } from '@/config/waffo';
import { filterPublicConfigs } from '@/modules/config/service';

const publicKeys = [
  'app_name',
  'app_description',
  'app_logo',
  'invite_code_required',
  'credits_enabled',
  'billing_enabled',
  'payments_enabled',
  'apikeys_enabled',
  'tickets_enabled',
  // Custom URL schemes /auth-callback may hand a session token to.
  'desktop_auth_schemes',
  'select_payment_enabled',
  'default_payment_provider',
  'stripe_enabled',
  'creem_enabled',
  'paypal_enabled',
  'alipay_enabled',
  'wechat_enabled',
  'google_analytics_id',
  'plausible_domain',
  'plausible_src',
];

export function projectPublicConfig(configs: Record<string, string>) {
  const result = filterPublicConfigs(configs, publicKeys);
  const waffoProductIds = listWaffoCheckoutProductIds(configs);
  result.waffo_enabled = waffoProductIds.length ? 'true' : 'false';
  result.waffo_product_ids = JSON.stringify(waffoProductIds);
  const {
    socialProviders: { google, github },
    oneTapEnabled,
    emailEnabled,
    passwordResetEnabled,
    verificationEnabled,
  } = authChannels(configs);
  result.google_auth_enabled = String(!!google);
  result.github_auth_enabled = String(!!github);
  result.google_one_tap_enabled = String(oneTapEnabled);
  if (google) result.google_client_id = google.clientId;
  result.email_auth_enabled = String(emailEnabled);
  result.password_reset_enabled = String(passwordResetEnabled);
  result.email_verification_enabled = String(verificationEnabled);
  return result;
}
