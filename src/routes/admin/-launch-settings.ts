import type { Step } from '@/lib/site-ops';

export const launchSettings: Partial<
  Record<Step, { tab: string; group: string }>
> = {
  brand: { tab: 'general', group: 'appinfo' },
  login: { tab: 'auth', group: 'email_auth' },
  mail: { tab: 'email', group: 'email_general' },
  storage: { tab: 'storage', group: 'r2' },
  payment: { tab: 'payment', group: 'basic_payment' },
};
export function launchTarget(value: unknown) {
  if (typeof value !== 'string' || !Object.hasOwn(launchSettings, value))
    return;
  return { step: value, ...launchSettings[value as Step]! };
}
