import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createScheduler, schedulerEnabled } from '../src/server/scheduler';

test('only an opted-in non-test server starts', () => {
  assert.equal(schedulerEnabled({}), false);
  assert.equal(
    schedulerEnabled({ NODE_ENV: 'test', ENABLE_IN_PROCESS_SCHEDULER: 'true' }),
    false
  );
  assert.equal(
    schedulerEnabled({
      NODE_ENV: 'production',
      ENABLE_IN_PROCESS_SCHEDULER: '1',
    }),
    true
  );
});
test('UTC slots, error isolation, shutdown and deduplication', async () => {
  const events: string[] = [];
  const good = async () => {};
  const scheduler = createScheduler(
    {
      ai: async () => {
        throw Error('fixture');
      },
      google: good,
      ops: good,
      product: good,
      prune: good,
    },
    async (name, ok) => {
      events.push(name + ok);
    }
  );
  const run = (minute: number) =>
    scheduler.tick(Date.UTC(2026, 1, 1, 2, minute));
  await run(1);
  assert.equal(events.length, 0);
  await run(5);
  assert.deepEqual(events.sort(), ['aifalse', 'googletrue']);
  await run(5);
  assert.equal(events.length, 2);
  await run(15);
  assert.equal(events.length, 5);
  await run(60);
  assert.equal(events.length, 10);
  assert.ok(events.includes('producttrue') && events.includes('prunetrue'));
  await scheduler.stop();
  await run(75);
  assert.equal(events.length, 10);
});
test('a slow job cannot reenter or block other slots', async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let slow = 0,
    fast = 0;
  const scheduler = createScheduler(
    {
      ai: async () => {
        slow++;
        await pending;
      },
      google: async () => {
        fast++;
      },
    },
    async () => {}
  );
  const first = scheduler.tick(0);
  await new Promise<void>((resolve) => setImmediate(resolve));
  await scheduler.tick(300000);
  assert.equal(slow, 1);
  assert.equal(fast, 2);
  release();
  await first;
  await scheduler.stop();
});
