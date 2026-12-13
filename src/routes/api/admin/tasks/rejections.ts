import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/tasks/rejections')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('tasks_rejections', context),
    },
  },
});
