import assert from 'node:assert/strict';
import test from 'node:test';

import { observeRequestErrors } from '../src/server/request-errors';

type Log = Parameters<Parameters<typeof observeRequestErrors>[1]>[0];

test('records returned 5xx and thrown failures without capturing response content', async () => {
  const logs: Log[] = [];
  const capture = (handler: () => Promise<Response>) =>
    observeRequestErrors(
      handler,
      async (entry) => {
        logs.push(entry);
      },
      performance.now()
    );

  for (const status of [200, 400, 503]) {
    const response = new Response('private callback body', { status });
    assert.equal(await capture(async () => response), response);
  }
  for (const cause of [
    new Response(null, { status: 303 }),
    new Response('private body', { status: 502 }),
    new Error('private stack data'),
  ]) {
    await assert.rejects(
      capture(async () => {
        throw cause;
      }),
      (error) => error === cause
    );
  }

  assert.deepEqual(
    logs.map(({ durationMs, ...entry }) => {
      assert.ok(
        typeof durationMs === 'number' &&
          Number.isInteger(durationMs) &&
          durationMs >= 0
      );
      return entry;
    }),
    ['http_503', 'http_502', undefined].map((code) => ({
      category: 'exception',
      level: 'error',
      event: code ? 'http_5xx' : 'unhandled_exception',
      ...(code ? { code } : {}),
      source: 'server',
    }))
  );
});

test('failure of the log writer preserves the original response and error', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const record = async () => {
    throw new Error('private database error');
  };
  const response = new Response(null, { status: 502 });
  assert.equal(
    await observeRequestErrors(async () => response, record, performance.now()),
    response
  );
  const original = new Error('original error');
  await assert.rejects(
    observeRequestErrors(
      async () => {
        throw original;
      },
      record,
      performance.now()
    ),
    (error) => error === original
  );
  assert.deepEqual(
    warn.mock.calls.map((call) => call.arguments),
    [['system_log_write_failed'], ['system_log_write_failed']]
  );
});
