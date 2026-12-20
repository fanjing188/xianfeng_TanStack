import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/rewards/delete')({
  server: {
    handlers: {
      POST: (context) => runAdminRoute('rewards_delete', context),
    },
  },
});
