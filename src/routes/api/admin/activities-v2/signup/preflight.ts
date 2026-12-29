import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute(
  '/api/admin/activities-v2/signup/preflight'
)({
  server: {
    handlers: {
      POST: (context) => runAdminRoute('activities_signup_preflight', context),
    },
  },
});
