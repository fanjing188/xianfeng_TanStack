import { isCloudflareWorker } from '@/core/db/runtime';
import { taskCode, validProviderTaskId } from '@/config/tasks';
import { processingModeratedReceipts } from '@/modules/ai-tasks/service';

import {
  settleModeratedTask,
  type ModeratedTaskDependencies,
  type TerminalGeneration,
} from './moderation';

type Receipt = Awaited<ReturnType<typeof processingModeratedReceipts>>[number];

type Options = Omit<ModeratedTaskDependencies, 'polling'> & {
  /** A stable, server-defined name for one workflow and provider account. */
  key: string;
  provider: string;
  /** Query the original receipt only. Return undefined while pending. */
  query: (input: {
    providerTaskId: string;
    model: string;
    signal: AbortSignal;
  }) => Promise<
    { providerTaskId: string; generation: TerminalGeneration } | undefined
  >;
};

const pollers = new Set<{ resume(): Promise<void> }>();
export async function resumeModeratedPollers() {
  await Promise.all(Array.from(pollers, (poller) => poller.resume()));
}

const initialDelay = 8_000;
const maxDelay = 300_000;
const automaticWindow = 72 * 60 * 60 * 1000;

/** One instance per workflow in a long-lived, single Node process. */
export function createModeratedTaskPoller(options: Options) {
  const { key, provider, storage, moderation, query } = options;
  if (!taskCode.test(key) || !provider.trim() || isCloudflareWorker)
    throw new Error('Invalid Node task polling configuration');

  const scheduled = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Map<string, Promise<boolean>>();
  const queue: Array<() => void> = [];
  let available = 4;
  let stopped = false;
  const deps: ModeratedTaskDependencies = {
    storage,
    moderation,
    polling: { key, provider, watch },
  };

  function matches(
    row: Receipt | undefined
  ): row is Receipt & { providerTaskId: string } {
    if (!row || !validProviderTaskId(row.providerTaskId)) return false;
    try {
      const info = JSON.parse(row.taskInfo ?? '{}');
      return (
        info?.pollingKey === key &&
        !info.costReview &&
        (info.moderation?.input === 'allow' ||
          (info.moderation?.policy === 'off' &&
            info.moderation.input === 'disabled'))
      );
    } catch {
      return false;
    }
  }

  async function check(id: string) {
    const [row] = await processingModeratedReceipts(provider, { id });
    if (
      !matches(row) ||
      stopped ||
      Date.now() - row.createdAt.getTime() >= automaticWindow
    )
      return false;
    const result = await query({
      providerTaskId: row.providerTaskId,
      model: row.model,
      signal: AbortSignal.timeout(30_000),
    });
    if (!result || result.providerTaskId !== row.providerTaskId) return true;
    await settleModeratedTask(deps, {
      taskId: id,
      provider,
      providerTaskId: row.providerTaskId,
      generation: result.generation,
      source: 'poll',
    });
    return false;
  }

  // Queue excess checks in order. A slow task occupies just one slot.
  async function queuedCheck(id: string) {
    if (available) available--;
    else await new Promise<void>((resolve) => queue.push(resolve));
    try {
      return stopped ? false : await check(id);
    } finally {
      const next = queue.shift();
      if (next) next();
      else available++;
    }
  }

  function poll(id: string) {
    const active = running.get(id);
    if (active) return active;
    const request = queuedCheck(id)
      .catch(() => {
        console.error('AI task status check failed');
        return true;
      })
      .finally(() => running.delete(id));
    running.set(id, request);
    return request;
  }

  function watch(id: string, delay = initialDelay) {
    if (stopped || scheduled.has(id)) return;
    const timer = setTimeout(async () => {
      const retry = await poll(id);
      scheduled.delete(id);
      if (retry) watch(id, Math.min(delay * 2, maxDelay));
    }, delay);
    timer.unref?.();
    scheduled.set(id, timer);
  }

  const poller = {
    deps,
    /** Call at server startup. Repeated scans coalesce by local task ID. */
    async resume() {
      let after: string | undefined;
      while (!stopped) {
        const rows = await processingModeratedReceipts(provider, { after });
        for (const row of rows) if (matches(row)) watch(row.id);
        if (rows.length < 50) return;
        after = rows.at(-1)!.id;
      }
    },
    /** The owner must come from the authenticated session. */
    async refresh(userId: string, id: string) {
      if (stopped || !userId || !id) return;
      const [row] = await processingModeratedReceipts(provider, { id, userId });
      if (!matches(row)) return;
      if (await poll(id)) watch(id);
    },
    stop() {
      pollers.delete(poller);
      stopped = true;
      for (const timer of scheduled.values()) clearTimeout(timer);
      scheduled.clear();
    },
  };
  pollers.add(poller);
  return poller;
}
