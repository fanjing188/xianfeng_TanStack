import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/pack-promos')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('pack_promos_read', context),
      POST: (context) => runAdminRoute('pack_promos_write', context),
    },
  },
});
