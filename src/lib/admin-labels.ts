import { tDynamic } from '@/core/i18n/dynamic';
import { m } from '@/paraglide/messages.js';

export function adminStatusLabel(prefix: string, status: string) {
  const key = `${prefix}${status}`;
  const label = tDynamic(key);
  return label === key ? m['admin.error.unknown_status']() : label;
}

export function adminPaymentProvider(provider: string) {
  if (provider === 'alipay') return m['admin.settings.option.alipay']();
  if (provider === 'wechat') return m['admin.settings.option.wechat']();
  if (provider === 'waffo') return m['admin.settings.option.waffo']();
  return provider;
}
