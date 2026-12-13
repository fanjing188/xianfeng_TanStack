import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/tasks/$id')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('tasks_get', context),
    },
  },
});
