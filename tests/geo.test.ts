import assert from 'node:assert/strict';
import test from 'node:test';

test('geo scope does not relax other traffic queries', async () => {
  const { adminOperations } = await import('../src/lib/admin-operations');
  const schema = adminOperations.find(
    (x) => x.name === 'analytics_traffic_bots'
  )!.schema;
  const ok = (q: object) => schema.safeParse(q).success;
  const view = 'geo';
  const from = '2026-01-01T00:00:00Z';
  const to = '2026-01-10T00:00:00Z';
  assert.ok(
    ok({
      view,
      range: '90d',
      purpose: 'user',
      platform: 'Claude',
      family: 'claude-user',
      group: '/pricing',
    })
  );
  assert.ok(ok({ view, from, to }));
  for (const bad of [
    { range: '90d' },
    { view: 'events', range: '90d' },
    { view: 'events', platform: 'Claude' },
    { view, from },
    { view, from, to, range: '7d' },
    { view, from: to, to: from },
    { view, from, to: '2026-06-10T00:00:00Z' },
    { view, from, to: '2026-01-10T00:01:00Z' },
    { view, group: '/account' },
    { view, family: 'google-extended' },
    { view, purpose: 'bogus' },
    { view, page: 10001 },
  ])
    assert.equal(ok(bad), false, JSON.stringify(bad));
});

test('known AI campaign labels resolve without accepting arbitrary input', async () => {
  const { trafficSourceHost } = await import('../src/lib/traffic-attribution');
  assert.equal(trafficSourceHost(null, 'chatgpt.com'), 'chatgpt.com');
  assert.equal(trafficSourceHost(null, 'gemini'), 'gemini.google.com');
  assert.equal(trafficSourceHost(null, 'chatgpt.com.example'), '');
});

test('distinguish search, user retrieval and training from policies and referral traffic', async () => {
  const { geoBot, geoReferral } = await import('../src/lib/geo');
  assert.deepEqual(geoBot('oai-searchbot'), {
    platform: 'OpenAI',
    purpose: 'search',
  });
  assert.equal(geoBot('Claude-User')?.purpose, 'user');
  assert.equal(geoBot('GPTBot')?.purpose, 'training');
  assert.equal(geoBot('google-extended'), undefined);
  assert.equal(geoBot('Googlebot')?.platform, 'Google');
  assert.equal(geoBot('constructor'), undefined);
  assert.equal(geoReferral('chatgpt.com.evil.test'), undefined);
  assert.equal(geoReferral('chatgpt.com'), 'ChatGPT');
  assert.equal(geoReferral('gemini.google.com'), 'Gemini');
  assert.equal(geoReferral('google.com'), undefined);
});
