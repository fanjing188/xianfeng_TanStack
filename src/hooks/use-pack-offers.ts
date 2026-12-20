import { useEffect, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiGet } from '@/lib/api-client';
import type { PackOffer } from '@/lib/pack-promo';

export function usePackOffers(enabled = true) {
  return useQuery({
    queryKey: ['payment', 'pack-offers'],
    queryFn: () =>
      apiGet<PackOffer[]>('/api/payment/pack-offers', { cache: 'no-store' }),
    enabled,
  });
}

export function useCheckoutRestoration(
  pending: boolean,
  navigating: RefObject<boolean>,
  restore: () => void
) {
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (!event.persisted || (pending && !navigating.current)) return;
      navigating.current = false;
      restore();
    }
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [pending, navigating, restore]);
}
