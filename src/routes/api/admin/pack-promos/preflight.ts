import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/pack-promos/preflight')({
  server: {
    handlers: {
      POST: (context) => runAdminRoute('pack_promos_preflight', context),
    },
  },
});
