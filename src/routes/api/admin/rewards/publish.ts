import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/rewards/publish')({
  server: {
    handlers: {
      POST: (context) => runAdminRoute('rewards_publish', context),
    },
  },
});
