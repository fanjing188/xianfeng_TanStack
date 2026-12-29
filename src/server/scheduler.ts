type Job = 'ai' | 'google' | 'ops' | 'prune' | 'product';
type Jobs = Partial<Record<Job, () => Promise<unknown>>>;
type Log = (name: Job, success: boolean, durationMs: number) => Promise<void>;
const minute = 60_000;

export function createScheduler(jobs: Jobs, log: Log) {
  const running = new Map<Job, Promise<void>>();
  const lastSlot = new Map<Job, number>();
  let stopped = false;
  async function tick(at = Date.now()) {
    if (stopped) return;
    const date = new Date(at);
    const due: Job[] = ['ai', 'google'];
    if (date.getUTCMinutes() % 15 === 0) {
      due.push('ops');
      if (date.getUTCHours() === 3 && date.getUTCMinutes() === 0)
        due.push('prune', 'product');
    }
    if (date.getUTCMinutes() % 5 !== 0) return;
    await Promise.all(
      due.map(async (name) => {
        const job = jobs[name];
        const slot = Math.floor(at / minute);
        if (!job || running.has(name) || (lastSlot.get(name) ?? -1) >= slot)
          return;
        lastSlot.set(name, slot);
        const start = Date.now();
        const run = Promise.resolve()
          .then(job)
          .then(
            () => true,
            () => false
          )
          .then((ok) => log(name, ok, Date.now() - start))
          .catch(() => console.warn('scheduler_log_failed'))
          .finally(() => running.delete(name));
        running.set(name, run);
        await run;
      })
    );
  }
  return {
    tick,
    async stop() {
      stopped = true;
      await Promise.all(running.values());
    },
  };
}

export function schedulerEnabled(env: NodeJS.ProcessEnv) {
  return (
    env.NODE_ENV !== 'test' &&
    ['1', 'true'].includes(env.ENABLE_IN_PROCESS_SCHEDULER ?? '')
  );
}

let shutdown: (() => Promise<void>) | undefined;
export async function startScheduler() {
  if (!schedulerEnabled(process.env) || shutdown) return shutdown;
  const { capabilities: c } = await import('@/product/capabilities');
  if (shutdown) return shutdown;
  const scheduler = createScheduler(
    {
      ai: c.ai
        ? async () =>
            (await import('./ai-tasks/polling')).resumeModeratedPollers()
        : undefined,
      google: c.googleTrafficSync
        ? async () =>
            (await import('./traffic/google-sync')).runScheduledGoogleSync()
        : undefined,
      ops: c.siteOps
        ? async () => (await import('./ops/run')).runOps('scheduled')
        : undefined,
      prune: c.trafficAnalytics
        ? async () =>
            (await import('@/modules/traffic/service')).pruneTrafficVisits()
        : undefined,
      product: async () =>
        (await import('@/product/scheduled.server')).dailyProductTask(),
    },
    async (event, ok, durationMs) => {
      if (c.database)
        await (
          await import('./system-log')
        ).recordSystemLog({
          category: 'scheduled',
          source: 'scheduler',
          event,
          level: ok ? 'success' : 'error',
          durationMs,
        });
    }
  );
  const timer = setInterval(() => void scheduler.tick(), 30_000);
  timer.unref();
  const stop = async () => {
    clearInterval(timer);
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
    await scheduler.stop();
    shutdown = undefined;
  };
  shutdown = stop;
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  void scheduler.tick();
  return stop;
}
