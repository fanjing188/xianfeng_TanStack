import {
  beginTaskRequest,
  failTask,
  findTaskRun,
  planTaskRun,
  planTaskTransition,
  rejectTaskRequest,
  transitionTask,
} from '@/core/tasks';
import {
  claimSync,
  finishSync,
  getSyncRow,
  setSyncHours,
  syncDefaults,
  syncHour,
  syncProviders,
  syncSnapshot,
  type SyncHours,
  type SyncProvider,
  type SyncResult,
  type SyncRow,
  type SyncSnapshot,
} from '@/modules/traffic/sync-storage';

export type SyncStatus = {
  hours: number;
  lastSuccess: number | null;
  nextRun: number | null;
  state: 'idle' | 'running' | SyncResult;
  lastAttempt: number | null;
};
type Mode = 'sync' | 'backfill' | 'scheduled';
const typeKey = 'traffic_google_sync';
const leaseMs = 10 * 60_000;

export class GoogleSyncError extends Error {
  constructor(
    readonly code: 'not_connected' | 'invalid_schedule' | 'sync_busy'
  ) {
    super(code);
  }
}

export type SyncCollection = {
  succeeded: number;
  failed: number;
  updates: SyncSnapshot;
};
export type SyncCollectInput = {
  provider: SyncProvider;
  generation: string;
  before: SyncSnapshot;
  startedAt: number;
  mode: Mode;
  signal: AbortSignal;
};

type Dependencies = {
  now(): number;
  generation(provider: SyncProvider): Promise<string | null>;
  collect(input: SyncCollectInput): Promise<SyncCollection>;
};

function present(
  provider: SyncProvider,
  row: SyncRow | undefined,
  generation: string | null,
  now: number
): SyncStatus {
  const hours = row?.hours ?? syncDefaults[provider];
  const current =
    generation && row?.generation === generation ? row : undefined;
  const until = row?.leaseUntil ?? 0;
  const busy = until > now;
  const expired = current?.state === 'running' && !busy;
  const due =
    expired || current?.lastAttempt == null
      ? now
      : current.lastAttempt + hours * syncHour;
  return {
    hours,
    lastSuccess: current?.lastSuccess ?? null,
    lastAttempt: current?.lastAttempt ?? null,
    nextRun: hours && generation ? Math.max(now, due, busy ? until : 0) : null,
    state: expired
      ? 'error'
      : ((current?.state as SyncStatus['state'] | undefined) ?? 'idle'),
  };
}

export function createGoogleSync(deps: Dependencies) {
  async function readState(provider: SyncProvider) {
    const row = await getSyncRow(provider);
    const generation = await deps.generation(provider);
    return {
      generation,
      row,
      status: present(provider, row, generation, deps.now()),
    };
  }

  async function getSyncStatus(): Promise<Record<SyncProvider, SyncStatus>> {
    const [gsc, ga4] = await Promise.all(syncProviders.map(readState));
    return { gsc: gsc.status, ga4: ga4.status };
  }

  async function readCache(provider: SyncProvider) {
    const { generation, row } = await readState(provider);
    return generation === null ? null : syncSnapshot(row, generation);
  }

  async function execute(
    provider: SyncProvider,
    mode: Mode,
    userId?: string
  ): Promise<SyncStatus> {
    const scheduled = mode === 'scheduled';
    const request = beginTaskRequest({ typeKey, userId });
    const { generation, row: previous, status } = await readState(provider);
    const now = deps.now();
    if (scheduled && (status.nextRun === null || status.nextRun > now))
      return status;
    if (!generation) {
      await rejectTaskRequest(request, {
        stage: 'validation',
        reason: 'not_connected',
      });
      throw new GoogleSyncError('not_connected');
    }
    const plan = planTaskRun({
      typeKey,
      requestId: request.id,
      userId,
      provider,
      source: scheduled ? 'scheduler' : 'admin',
      parameters: { mode },
    });
    const row = await claimSync(
      provider,
      generation,
      plan.run.id,
      now,
      scheduled,
      leaseMs,
      plan.steps,
      previous ?? null
    );
    if (!row) {
      if (!scheduled) {
        await rejectTaskRequest(request, {
          stage: 'validation',
          reason: 'sync_busy',
        });
        if (mode === 'backfill') throw new GoogleSyncError('sync_busy');
      }
      return (await readState(provider)).status;
    }

    const before = syncSnapshot(row, generation);
    let snapshot = before;
    let result: SyncResult = 'error';
    let code = 'sync_unavailable';
    try {
      // A live lease originally held by a dead process is recoverable. Its
      // old task cannot settle after our claim because completion is fenced.
      if (
        previous?.leaseId &&
        previous.leaseUntil != null &&
        previous.leaseUntil <= now
      )
        await failTask(previous.leaseId, 'sync_interrupted').catch(() => {});
      await transitionTask(plan.run.id, { status: 'processing' });
      if ((await deps.generation(provider)) === generation) {
        const work = await deps.collect({
          provider,
          generation,
          before,
          startedAt: now,
          mode,
          signal: AbortSignal.timeout(leaseMs - 30_000),
        });
        if ((await deps.generation(provider)) === generation) {
          result =
            work.failed === 0 && work.succeeded > 0
              ? 'success'
              : work.succeeded > 0
                ? 'partial'
                : 'error';
          code = result === 'partial' ? 'partial_sync' : 'sync_unavailable';
          snapshot = { ...before, ...work.updates };
        } else {
          code = 'connection_changed';
        }
      } else {
        code = 'connection_changed';
      }
    } catch {
      // Provider errors can contain private URLs and bodies. Record codes only.
    }
    const run = await findTaskRun(plan.run.id);
    if (run && (run.status === 'accepted' || run.status === 'processing')) {
      const terminal = planTaskTransition(
        run,
        result === 'success'
          ? { status: 'success', stage: 'success' }
          : { status: 'failed', stage: 'failed', errorCode: code }
      );
      await finishSync(row, result, deps.now(), snapshot, terminal);
    }
    return (await readState(provider)).status;
  }

  async function runSync(
    provider: SyncProvider,
    action: 'sync' | 'schedule' | 'backfill',
    userId: string,
    hours?: number
  ): Promise<SyncStatus> {
    if (action === 'schedule') {
      if (hours === undefined || ![0, 1, 6, 12, 24].includes(hours))
        throw new GoogleSyncError('invalid_schedule');
      await setSyncHours(provider, hours as SyncHours);
      return (await readState(provider)).status;
    }
    return execute(provider, action, userId);
  }

  async function tick() {
    const outcomes = await Promise.allSettled(
      syncProviders.map((provider) => execute(provider, 'scheduled'))
    );
    if (outcomes.some((item) => item.status === 'rejected'))
      throw new Error('google_sync_tick_failed');
  }

  return { getSyncStatus, runSync, readCache, tick };
}

const instance = createGoogleSync({
  now: Date.now,
  generation: async (provider) =>
    (await import('./google-sync-reports')).currentGoogleGeneration(provider),
  collect: async (input) =>
    (await import('./google-sync-reports')).collectGoogleReports(input),
});
export const { getSyncStatus, runSync } = instance;
export const readGoogleSyncCache = instance.readCache;

let activeStop: (() => void) | undefined;
export function startGoogleSyncScheduler(tick = instance.tick) {
  if (activeStop) return activeStop;
  const stop = () => {
    if (activeStop !== stop) return;
    activeStop = undefined;
    clearTimeout(timer);
  };
  activeStop = stop;
  const loop = async () => {
    try {
      await tick();
    } catch {
      console.error('Google traffic sync scheduler unavailable');
    } finally {
      if (activeStop === stop) {
        timer = setTimeout(loop, 60_000);
        timer.unref?.();
      }
    }
  };
  let timer = setTimeout(loop, 1000);
  timer.unref?.();
  return stop;
}

export const runScheduledGoogleSync = instance.tick;
