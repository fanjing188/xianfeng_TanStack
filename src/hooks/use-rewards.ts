import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { capabilities } from '@/product/capabilities';

import { useSession } from '@/core/auth/client';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import type { Rewards } from '@/lib/rewards';

import { useVisitor } from './use-visitor';

export function useRewards() {
  const session = useSession();
  const visitor = useVisitor(false);
  const key = [
    session.data?.user.id,
    visitor.data?.linked,
    session.data?.user.emailVerified,
  ];
  const query = useQuery({
    queryKey: ['rewards', ...key],
    queryFn: () => apiGet<Rewards>('/api/rewards'),
    enabled:
      capabilities.credits &&
      capabilities.auth &&
      capabilities.database &&
      !session.isPending,
    staleTime: 30000,
    retry: 1,
    refetchInterval: 60000,
  });
  const { refetch } = query,
    at = query.data?.refreshAt;
  useEffect(() => {
    if (!at) return;
    const wait = Date.parse(at) - Date.now();
    if (wait > 60000) return;
    const timer = setTimeout(() => void refetch(), Math.max(1000, wait + 150));
    return () => clearTimeout(timer);
  }, [at, refetch, query.dataUpdatedAt]);
  return {
    query,
    key,
    available:
      query.data?.identity === 'eligible' &&
      query.data.offers.some((o) => o.state === 'available'),
  };
}
export function useClaim() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: { id: string; token?: string }) => {
      const redeem = () =>
        apiPost<{ amount: number; balance: number; repeated: boolean }>(
          '/api/rewards/claim',
          body
        );
      try {
        return await redeem();
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          error.message !== 'reward_device_required'
        )
          throw error;
        await new Promise((resolve) => setTimeout(resolve, 300));
        return redeem();
      }
    },
    onSettled: async () => {
      // Keep buttons disabled across the short server-side claim interval.
      const cooldown = new Promise((resolve) => setTimeout(resolve, 300));
      await Promise.all(
        [
          'rewards',
          'credits-balance',
          'reward-history',
          'user-credits',
          'credits',
        ].map((key) => client.invalidateQueries({ queryKey: [key] }))
      );
      await cooldown;
    },
  });
}
