import type { recordSystemLog } from '@/server/system-log';

export async function observeRequestErrors(
  handle: () => Promise<Response>,
  record: typeof recordSystemLog,
  started: number
): Promise<Response> {
  const log = (event: 'http_5xx' | 'unhandled_exception', status?: number) =>
    record({
      category: 'exception',
      level: 'error',
      event,
      source: 'server',
      ...(status ? { code: 'http_' + status } : {}),
      durationMs: Math.round(performance.now() - started),
    }).catch(() => console.warn('system_log_write_failed'));

  let response: Response;
  try {
    response = await handle();
  } catch (cause) {
    if (cause instanceof Response) {
      if (cause.status >= 500) await log('http_5xx', cause.status);
    } else {
      await log('unhandled_exception');
    }
    throw cause;
  }
  if (response.status >= 500) await log('http_5xx', response.status);
  return response;
}
