import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/ops/submit')({
  server: {
    handlers: {
      POST: (context) => runAdminRoute('ops_submit', context),
    },
  },
});
