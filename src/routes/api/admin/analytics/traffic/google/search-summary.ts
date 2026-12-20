import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute(
  '/api/admin/analytics/traffic/google/search-summary'
)({
  server: {
    handlers: {
      GET: (context) =>
        runAdminRoute('analytics_traffic_google_search_summary', context),
    },
  },
});
