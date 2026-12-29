import { definePlugin } from 'nitro';

// Nitro loads the Vite SSR service lazily. Wake the local handler at boot even
// when no HTTP requests arrive. No network connection or public control route.
export default definePlugin((nitro) => {
  if (
    process.env.NODE_ENV === 'test' ||
    !['1', 'true'].includes(process.env.ENABLE_IN_PROCESS_SCHEDULER ?? '')
  )
    return;
  queueMicrotask(() => {
    void Promise.resolve()
      .then(() => nitro.fetch(new Request('http://localhost/robots.txt')))
      .then((response) => response.body?.cancel())
      .catch(() => console.error('scheduler_warmup_failed'));
  });
});
