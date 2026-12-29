import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/activity-risk/policies')({
  server: {
    handlers: {
      POST: (context) => runAdminRoute('activity_policy_write', context),
    },
  },
});
