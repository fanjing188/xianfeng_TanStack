import { m } from '@/paraglide/messages.js';

import { getAdminMessage } from './admin-messages';

// The build plugin keeps SSR synchronous and splits the client catalog.
export function tDynamic(key: string): string {
  const fn = Object.hasOwn(m, key)
    ? (m as Record<string, unknown>)[key]
    : getAdminMessage(key);
  return typeof fn === 'function' ? fn() : key;
}
