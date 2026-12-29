import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/activities-v2/signup/')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('activities_signup_read', context),
      POST: (context) => runAdminRoute('activities_signup_save', context),
    },
  },
});
