import assert from 'node:assert/strict';
import test from 'node:test';

const snapshot = {
  creationTime: '2026-12-18T15:55:35.000000',
  prefixes: [{ ipv4Prefix: '192.0.2.0/27' }, { ipv6Prefix: '2001:db8:1::/64' }],
};
const now = Date.parse('2026-12-19T05:00:00Z');
const ua =
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
test('GEO feed status distinguishes disabled, idle and failed without exposing provider errors', async (t) => {
  const { googleFeedHealth, googlebotMatches } =
    await import('../src/server/traffic/googlebot-verifier');
  delete process.env.TRAFFIC_GOOGLEBOT_VERIFY;
  assert.equal(googleFeedHealth().state, 'off');
  process.env.TRAFFIC_GOOGLEBOT_VERIFY = 'true';
  try {
    assert.equal(googleFeedHealth().state, 'idle');
    t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ message: 'private' }, { status: 503 })
    );
    assert.equal(
      await googlebotMatches(
        new Headers({ 'cf-connecting-ip': '192.0.2.1' }),
        ua
      ),
      false
    );
    assert.deepEqual(googleFeedHealth(), {
      family: 'googlebot',
      state: 'error',
      updatedAt: null,
    });
  } finally {
    delete process.env.TRAFFIC_GOOGLEBOT_VERIFY;
  }
});

test('Google common crawler snapshot: only regular Googlebot within exact fresh IPv4 and IPv6 ranges', async () => {
  const { compileGoogleRanges } =
    await import('../src/server/traffic/googlebot-verifier');
  const check = compileGoogleRanges(snapshot, now);
  assert.ok(check);
  for (const ip of ['192.0.2.31', '2001:db8:1::ab'])
    assert.ok(check(ip, ua, now));
  for (const ip of [
    '192.0.2.32',
    '2001:db8:2::ab',
    '::ffff:192.0.2.1',
    '192.0.2.1, 192.0.2.2',
    '2001:db8:1::a%1',
    '',
  ])
    assert.equal(check(ip, ua, now), false);
  for (const agent of [
    'Googlebot-Image/1.0',
    'Googlebot-Video/1.0',
    'Google-InspectionTool/1.0',
    ua + ' Google-InspectionTool/1.0',
    'FakeGooglebot/2.1',
    ua + ' Googlebot-Image/1.0',
    'GoogleOther/1.0',
  ])
    assert.equal(check('192.0.2.1', agent, now), false);
  assert.equal(check('192.0.2.1', ua, now + 8 * 86400000), false);
  for (const bad of [
    null,
    { ...snapshot, creationTime: '2030-01-01T00:00:00Z' },
    { ...snapshot, creationTime: '2026-01-01T00:00:00Z' },
    { ...snapshot, prefixes: [] },
    { ...snapshot, prefixes: [{ ipv4Prefix: '0.0.0.0/0' }] },
  ])
    assert.equal(compileGoogleRanges(bad, now), null);
});
