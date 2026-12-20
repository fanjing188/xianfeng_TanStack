import assert from 'node:assert/strict';
import test from 'node:test';

import { channelSeries, sourceInfo } from '../src/lib/traffic-channels';

test('channel attribution respects hostname boundaries and separates AI, crawlers and missing evidence', () => {
  assert.equal(sourceInfo('www.google.com').channel, 'search');
  assert.equal(sourceInfo('google.com.example.org').channel, 'referral');
  assert.equal(sourceInfo('notgoogle.com').channel, 'referral');
  assert.equal(sourceInfo('gemini.google.com').channel, 'ai');
  assert.equal(sourceInfo('chatgpt.com').label, 'ChatGPT');
  assert.equal(sourceInfo('newsletter').channel, 'email');
  assert.deepEqual(sourceInfo('internal'), {
    channel: 'internal',
    label: 'internal',
  });
  for (const direct of ['', 'direct', '(direct)']) {
    assert.equal(sourceInfo(direct).channel, 'unknown');
  }
  assert.equal(sourceInfo('m.facebook.com').channel, 'social');
  const rows = channelSeries(
    [
      {
        bucket: '2026-12-01T01:00:00.000Z',
        sourceHost: 'chatgpt.com',
        humanTotal: 3,
      },
      {
        bucket: '2026-12-01T02:00:00.000Z',
        sourceHost: 'claude.ai',
        humanTotal: 1,
      },
      {
        bucket: '2026-12-01T02:00:00.000Z',
        sourceHost: 'internal',
        humanTotal: 5,
      },
      {
        bucket: '2026-12-01T02:00:00.000Z',
        sourceHost: '',
        humanTotal: 2,
      },
    ],
    '7d'
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ai, 4);
  assert.equal(rows[0].internal, 5);
  assert.equal(rows[0].unknown, 2);
});
