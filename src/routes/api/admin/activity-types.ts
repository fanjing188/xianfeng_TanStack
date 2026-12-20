import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/activity-types')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('activity_types_read', context),
      POST: (context) => runAdminRoute('activity_types_write', context),
    },
  },
});
