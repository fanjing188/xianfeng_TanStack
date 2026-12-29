import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/ops/read')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('ops_read', context),
    },
  },
});
