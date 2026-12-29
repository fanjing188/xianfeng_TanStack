import { createFileRoute } from '@tanstack/react-router';
import { toTaskView } from '@/server/ai-tasks/moderation';
import { getPrivateTaskReadUrl } from '@/server/ai-tasks/private-preview';
import { businessSession } from '@/server/guest/identity';
import { sameOrigin } from '@/server/guest/shared';
import { ownerTaskEntry } from '@/server/task-entry';

import {
  findTask,
  ownerTaskRows,
  ownerTaskSteps,
  readTaskNotice,
} from '@/modules/ai-tasks/service';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData, respErr, respOk } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };
const missing = () => respErr('task_not_found', { headers, status: 404 });
function summary(row: Awaited<ReturnType<typeof ownerTaskRows>>[number]) {
  const {
    id,
    status,
    createdAt,
    finishedAt,
    stage,
    progress,
    anomaly,
    typeKey,
    mediaType,
  } = row;
  const receiptPending =
    anomaly === 'submission_unknown' && status === 'processing';
  const phase =
    stage === 'submission'
      ? 'submitting'
      : stage === 'output_review'
        ? 'review'
        : stage === 'storage'
          ? 'saving'
          : 'generating';
  return {
    taskId: id,
    status,
    createdAt,
    finishedAt,
    progress: progress ?? undefined,
    receiptPending,
    phase,
    entry: ownerTaskEntry(row.parameters),
    typeKey,
    mediaType,
  };
}
async function handle({ request }: { request: Request }) {
  const write = request.method === 'PUT';
  if (!sameOrigin(request))
    return respErr('forbidden', { headers, status: 403 });
  const params = new URL(request.url).searchParams;
  const id = params.get(write ? 'read' : 'taskId');
  if ((write || id !== null) && (!id || !/^[-\w]{1,191}$/.test(id)))
    return missing();
  const keyPrefix =
    'user-tasks-' +
    (write
      ? 'read'
      : id
        ? 'detail'
        : params.has('active')
          ? 'inbox'
          : params.get('filter') === 'active'
            ? 'running'
            : ['success', 'failed', 'canceled'].includes(
                  params.get('filter') ?? ''
                )
              ? 'finished'
              : 'history');
  const limit = (extraKey?: string) =>
    enforceMinIntervalRateLimit(request, {
      keyPrefix,
      intervalMs: extraKey ? 100 : 50,
      extraKey,
    });
  const blocked = limit();
  if (blocked) return blocked;
  try {
    const session = await businessSession(request, 'read');
    if (!session?.user)
      return respErr('unauthorized', { headers, status: 401 });
    const userId = session.user.id;
    const limited = limit(userId);
    if (limited) return limited;
    if (write && id)
      return (await readTaskNotice(userId, id))
        ? respOk({ headers })
        : missing();
    if (id) {
      const [row] = await ownerTaskRows(userId, 'all', 1, id);
      const task = row && (await findTask(id, userId));
      if (!row || !task) return missing();
      const view = await toTaskView(
        {
          getReadUrl: async (key) =>
            task.provider === 'tools_mock' && task.model === 'landscape_fixture'
              ? '/api/tools/ai?id=' + encodeURIComponent(id) + '&image=1'
              : getPrivateTaskReadUrl(row.typeKey, key),
        },
        task
      );
      return respData(
        {
          ...summary(row),
          ...view,
          steps: await ownerTaskSteps(userId, id),
          result: view.result && {
            texts: view.result.texts,
            images: view.result.images.filter((i) => i.url),
          },
        },
        { headers }
      );
    }
    const filter =
      params.get('active') === '1' ? 'inbox' : (params.get('filter') ?? 'all');
    const page = Number(params.get('page') ?? 1);
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 10000 ||
      !(
        filter === 'inbox' ||
        filter === 'active' ||
        filter === 'success' ||
        filter === 'failed' ||
        filter === 'canceled' ||
        filter === 'all'
      )
    )
      return respErr('invalid_filter', { headers, status: 400 });
    const rows = await ownerTaskRows(userId, filter, page);
    return respData(
      {
        items: (filter === 'inbox' ? rows : rows.slice(0, 20)).map(summary),
        hasMore: filter !== 'inbox' && rows.length > 20,
      },
      { headers }
    );
  } catch {
    return respErr('task_unavailable', { headers, status: 503 });
  }
}
export const Route = createFileRoute('/api/ai/tasks')({
  server: { handlers: { GET: handle, PUT: handle } },
});
