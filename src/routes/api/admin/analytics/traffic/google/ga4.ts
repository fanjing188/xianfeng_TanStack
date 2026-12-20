import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/analytics/traffic/google/ga4')(
  {
    server: {
      handlers: {
        GET: (context) =>
          runAdminRoute('analytics_traffic_google_ga4', context),
      },
    },
  }
);
