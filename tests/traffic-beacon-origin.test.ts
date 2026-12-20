import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the beacon route checks origin before reading or rate limiting a request', async () => {
  process.env.VITE_APP_URL = 'https://site.test';
  const { Route } = await import('../src/routes/api/analytics/collect');
  const { POST } = Route.options.server!.handlers as {
    POST: (input: { request: Request }) => Promise<Response>;
  };
  function post(origin?: string) {
    return POST({
      request: new Request('https://site.test/api/analytics/collect', {
        method: 'POST',
        headers: origin ? { origin } : {},
        body: 'invalid fixture payload',
      }),
    });
  }

  assert.equal((await post('https://external.test')).status, 403);
  assert.equal((await post()).status, 403);
  assert.equal((await post('https://site.test')).status, 400);
  assert.equal((await post('https://external.test')).status, 403);
  assert.equal((await post('https://site.test')).status, 429);
});
