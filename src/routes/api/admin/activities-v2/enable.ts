import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/activities-v2/enable')({
  server: {
    handlers: {
      POST: (context) => runAdminRoute('activities_v2_enable', context),
    },
  },
});
