import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/guest')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('guest_overview', context),
      DELETE: (context) => runAdminRoute('guest_campaign_delete', context),
      PUT: (context) => runAdminRoute('guest_campaign', context),
      PATCH: (context) => runAdminRoute('guest_restrict', context),
      POST: (context) => runAdminRoute('guest_configure', context),
    },
  },
});
