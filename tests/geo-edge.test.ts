import assert from 'node:assert/strict';
import test from 'node:test';

test('partial datasets do not manufacture zero counts and credentials are opt-in', async () => {
  const { createEdgeReader } = await import('../src/server/traffic/geo-edge');
  const cfg = { zone: '0'.repeat(32), token: 'fixture', host: 'example.test' };
  let calls = 0;
  const request = async (_: string, init: RequestInit) => {
    calls++;
    return Response.json(
      JSON.parse(String(init.body)).query.includes('firewallEvents')
        ? { errors: [{ message: 'private' }] }
        : { data: { viewer: { zones: [{ rows: [] }] } } }
    );
  };
  const disabled = await createEdgeReader(
    { ...cfg, token: '' },
    request
  )('gptbot');
  assert.equal(disabled.state, 'off');
  assert.equal(calls, 0);
  const partial = await createEdgeReader(cfg, request)('gptbot');
  assert.equal(partial.state, 'partial');
  assert.equal(partial.requests, 0);
  assert.equal(partial.blocks, null);
  assert.equal(JSON.stringify(partial).includes('private'), false);
});

test('edge reader requires a valid zone, token and site host', async () => {
  const { createEdgeReader } = await import('../src/server/traffic/geo-edge');
  const settings = {
    zone: '0'.repeat(32),
    token: 'fixture',
    host: 'example.test',
  };
  for (const invalid of [
    { zone: 'not-a-zone' },
    { token: 'bad token' },
    { host: 'localhost' },
    { host: 'https://example.test' },
  ]) {
    const read = createEdgeReader({ ...settings, ...invalid }, async () => {
      assert.fail('Invalid edge settings must never make a request');
    });
    assert.equal((await read('gptbot')).state, 'off');
  }
});

test('edge report scopes both Cloudflare queries to host + UA, caches and redacts results', async () => {
  const { createEdgeReader } = await import('../src/server/traffic/geo-edge');
  let calls = 0;
  const cfg = {
    zone: 'a'.repeat(32),
    token: 'mock-value',
    host: 'example.test',
  };
  const read = createEdgeReader(cfg, async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, 'https://api.cloudflare.com/client/v4/graphql');
    assert.equal(init.redirect, 'error');
    const { query, variables } = JSON.parse(String(init.body));
    assert.equal(variables.host, 'example.test');
    assert.equal(variables.ua, '%OAI-SearchBot%');
    assert.ok(query.includes('clientRequestHTTPHost: $host'));
    assert.ok(query.includes('userAgent_like: $ua'));
    const firewall = query.includes('firewallEventsAdaptiveGroups');
    const rows = firewall
      ? [
          { count: 3, dimensions: { action: 'managed_challenge' } },
          { count: 4, dimensions: { action: 'block' } },
        ]
      : [
          {
            count: 8,
            dimensions: {
              edgeResponseStatus: 200,
              cacheStatus: 'hit',
              userAgent: 'private',
            },
          },
          {
            count: 3,
            dimensions: { edgeResponseStatus: 403, cacheStatus: 'dynamic' },
          },
        ];
    return Response.json({ data: { viewer: { zones: [{ rows }] } } });
  });
  const [a, b] = await Promise.all([
    read('oai-searchbot'),
    read('oai-searchbot'),
  ]);
  assert.equal(a.state, 'ready');
  assert.equal(a.requests, 11);
  assert.equal(a.hits, 8);
  assert.equal(a.denied, 3);
  assert.equal(a.blocks, 4);
  assert.equal(a.challenges, 3);
  assert.ok(!JSON.stringify(a).includes('private'));
  assert.deepEqual(a, b);
  assert.deepEqual(await read('oai-searchbot'), a);
  assert.equal(calls, 2);
  assert.equal((await read('bogus')).state, 'off');
  assert.equal(calls, 2);
});
