import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/activity-risk/')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('activity_risk_read', context),
      PUT: (context) => runAdminRoute('activity_risk_write', context),
    },
  },
});
