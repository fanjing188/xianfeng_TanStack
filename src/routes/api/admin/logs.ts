import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/logs')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('logs_list', context),
    },
  },
});
