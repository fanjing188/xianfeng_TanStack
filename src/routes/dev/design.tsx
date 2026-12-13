import { lazy } from 'react';
import { createFileRoute, notFound } from '@tanstack/react-router';

export const Route = createFileRoute('/dev/design')({
  ssr: !import.meta.env.DEV,
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound();
  },
  head: () => ({ meta: [{ name: 'robots', content: 'noindex,nofollow' }] }),
  component: import.meta.env.DEV
    ? lazy(() => import('@/blocks/design-preview'))
    : () => null,
});
