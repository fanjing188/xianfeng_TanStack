import { createContext, useContext, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiGet } from '@/lib/api-client';

export type PublicConfig = Record<string, string>;

export const PublicConfigContext = createContext<PublicConfig | undefined>(
  undefined
);
const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

// Public runtime config (auth methods, social login ids, …) — shared by
// sign-in/sign-up/forgot-password/google-one-tap/pricing. Deduped and
// cached by react-query.
export function usePublicConfig(snapshot?: PublicConfig) {
  const provided = useContext(PublicConfigContext);
  const initial = snapshot ?? provided;
  const hydrated = useSyncExternalStore(subscribe, clientReady, serverReady);
  return useQuery({
    queryKey: ['public-config'],
    queryFn: () =>
      apiGet<PublicConfig>('/api/config/public', { cache: 'no-store' }),
    initialData: initial,
    initialDataUpdatedAt: 0,
    select: initial && !hydrated ? () => initial : undefined,
    staleTime: 0,
  });
}
