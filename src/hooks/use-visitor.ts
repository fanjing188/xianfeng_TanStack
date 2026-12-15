import { useQuery } from '@tanstack/react-query';
import { capabilities } from '@/product/capabilities';

import { apiGet, apiPost } from '@/lib/api-client';
import type { GuestInfo } from '@/lib/guest-policy';

export type Info = GuestInfo & {
  balance: number;
  linked: boolean;
  canLink: boolean;
};
export function useVisitor(enabled = true) {
  return useQuery({
    queryKey: ['visitor'],
    queryFn: () => apiGet<Info>('/api/guest'),
    retry: false,
    enabled: enabled && capabilities.auth && capabilities.database,
    staleTime: 15000,
  });
}
let pending: Promise<Info> | undefined;
export function ensureVisitor() {
  return (pending ??= apiPost('/api/guest', { action: 'initialize' })
    .then(() => apiGet<Info>('/api/guest'))
    .then((info) => {
      if (!info.active) throw Error('cookie_required');
      return info;
    })
    .finally(() => {
      pending = undefined;
    }));
}
