import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/rewards/pause')({
  server: {
    handlers: {
      POST: (context) => runAdminRoute('rewards_pause', context),
    },
  },
});
