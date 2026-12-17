import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/rewards')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('rewards_read', context),
      POST: (context) => runAdminRoute('rewards_create', context),
      PUT: (context) => runAdminRoute('rewards_update', context),
    },
  },
});
