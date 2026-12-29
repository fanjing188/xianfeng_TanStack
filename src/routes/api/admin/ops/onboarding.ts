import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/ops/onboarding')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('ops_onboarding_read', context),
      POST: (context) => runAdminRoute('ops_onboarding_write', context),
    },
  },
});
