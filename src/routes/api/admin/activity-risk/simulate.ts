import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/activity-risk/simulate')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('activity_risk_simulate', context),
    },
  },
});
