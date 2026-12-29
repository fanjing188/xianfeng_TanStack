import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/ops/cancel')({
  server: {
    handlers: {
      POST: (context) => runAdminRoute('ops_cancel', context),
    },
  },
});
