import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { matchPermission } from '../src/core/auth/rbac';
import { enforceMinIntervalRateLimit } from '../src/lib/rate-limit';
import {
  createGoogleHttp,
  googleHttp,
} from '../src/server/traffic/google-http';

const read = 'admin.analytics.traffic.read';
const manage = 'admin.analytics.traffic.google.manage';
const configure = 'admin.analytics.traffic.google.configure';
const sync = 'admin.analytics.traffic.google.sync';
const origin = 'https://site.example';
const endpoint = '/api/traffic-google';
const browserCookie = 'fixture=session';

type Dependencies = Parameters<typeof createGoogleHttp>[0];

function fixture(overrides: Partial<Dependencies> = {}) {
  const calls: string[] = [];
  const deps: Dependencies = {
    appUrl: () => origin,
    panelPath: () => '/control-room',
    readSession: async (headers) => {
      calls.push('session');
      return headers.get('cookie') === browserCookie
        ? { userId: 'user-1', sessionId: 'session-1' }
        : null;
    },
    userType: async () => 'user',
    permissionCodes: async () => [read],
    rateLimit: (_, { extraKey }) => {
      calls.push(extraKey ?? 'ip');
      return null;
    },
    connectionStatus: async () => {
      calls.push('status');
      return { gsc: 'connected', ga4: 'external' };
    },
    startGoogle: async () => assert.fail('unexpected start'),
    finishGoogle: async () => assert.fail('unexpected finish'),
    disconnectGoogle: async () => assert.fail('unexpected disconnect'),
    configureGoogle: async () => assert.fail('unexpected configure'),
    getSyncStatus: async () => assert.fail('unexpected sync status'),
    runSync: async () => assert.fail('unexpected sync run'),
    recordSystemLog: async () => {},
    ...overrides,
  };
  return { calls, http: createGoogleHttp(deps) };
}

function status(headers: HeadersInit = { cookie: browserCookie }) {
  return new Request(origin + endpoint, { headers });
}

const syncStatus = {
  hours: 6,
  lastSuccess: 1_700_000_000_000,
  nextRun: 1_700_021_600_000,
  state: 'success',
  lastAttempt: 1_700_000_000_000,
} as const;

test('GET exposes sync state only to readers with an explicit sync grant', async () => {
  const expected = {
    gsc: syncStatus,
    ga4: { ...syncStatus, state: 'idle' as const },
  };
  for (const [codes, statusCode, canSync] of [
    [[sync], 403, undefined],
    [[read], 200, false],
    [[read, manage, configure], 200, false],
    [[read, 'admin.analytics.traffic.google.*'], 200, false],
    [['*'], 200, false],
    [[read, sync], 200, true],
  ] as const) {
    let reads = 0;
    const dependencies = {
      permissionCodes: async () => [...codes],
      getSyncStatus: async () => {
        reads++;
        return expected;
      },
    };
    const { http } = fixture(dependencies);
    const response = await http.status(status());
    const { data } = await response.json();
    assert.equal(response.status, statusCode);
    assert.equal(data?.canSync, canSync);
    assert.deepEqual(data?.sync, canSync ? expected : undefined);
    assert.equal(reads, canSync ? 1 : 0);
  }
});

test('GET retains connection state when the optional sync storage is not migrated', async () => {
  const { http } = fixture({
    permissionCodes: async () => [read, sync],
    getSyncStatus: async () => {
      throw Object.assign(new Error('fixture: no such table'), {
        code: 'SQLITE_ERROR',
      });
    },
  });
  const response = await http.status(status());
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, {
    gsc: 'connected',
    ga4: 'external',
    canManage: false,
    canConfigure: false,
    canSync: true,
  });
});

test('configuration diagnostics restrict GSC type to configurators', async () => {
  for (const allowed of [false, true]) {
    const { http } = fixture({
      permissionCodes: async () =>
        allowed ? [read, manage, configure] : [read, manage],
      connectionStatus: async () => ({
        gsc: 'ready',
        ga4: 'ready',
        gscType: 'prefix',
      }),
    });
    const result = await (await http.status(status())).json();
    assert.equal(result.data.gscType, allowed ? 'prefix' : undefined);
  }
});

test('GET exposes only per-provider edit capability for ready clients to configurators', async () => {
  for (const [codes, gsc, ga4, capability, expected] of [
    [
      [read, manage, configure],
      'ready',
      'ready',
      { gsc: true, ga4: false },
      { gsc: true, ga4: false },
    ],
    [
      [read, manage, configure],
      'ready',
      'connected',
      { gsc: false, ga4: true },
      { gsc: false, ga4: false },
    ],
    [
      [read, manage, configure],
      'reauthorize',
      'ready',
      { gsc: true, ga4: true },
      { gsc: false, ga4: true },
    ],
    [
      [read, manage, configure],
      'ready',
      'ready',
      undefined,
      { gsc: false, ga4: false },
    ],
    [[read, manage], 'ready', 'ready', { gsc: true, ga4: true }, undefined],
    [[read, configure], 'ready', 'ready', { gsc: true, ga4: true }, undefined],
  ] as const) {
    const { http } = fixture({
      permissionCodes: async () => [...codes],
      connectionStatus: async (includeDiagnostics) => {
        assert.equal(includeDiagnostics, expected !== undefined);
        return {
          gsc,
          ga4,
          canEditConfiguration: capability,
          clientId: 'fixture-private-client-id',
          clientSecret: 'fixture-private-client-secret',
          property: 'fixture-private-property',
        };
      },
    });
    const response = await http.status(status());
    assert.equal(response.status, 200);
    const result = await response.text();
    assert.equal(result.includes('fixture-private'), false);
    assert.deepEqual(JSON.parse(result).data.canEditConfiguration, expected);
  }
});

test('GET returns only provider states and capabilities using IP then user limits', async () => {
  const { http, calls } = fixture();
  const response = await http.status(status());
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual(await response.json(), {
    code: 0,
    message: 'ok',
    data: {
      gsc: 'connected',
      ga4: 'external',
      canManage: false,
      canConfigure: false,
      canSync: false,
    },
  });
  assert.deepEqual(calls, ['ip', 'session', 'user-1', 'status']);
});

test('GET rejects anonymous and bearer requests (even with a valid cookie)', async () => {
  const { http, calls } = fixture();
  assert.equal((await http.status(status({}))).status, 401);
  assert.deepEqual(calls, ['ip', 'session']);
  calls.length = 0;
  assert.equal(
    (
      await http.status(
        status({ authorization: 'Bearer fixture', cookie: browserCookie })
      )
    ).status,
    401
  );
  assert.deepEqual(calls, ['ip']);
});

test('GET rejects privileged agent and guest identities and humans without read access', async () => {
  for (const type of ['api', 'guest', undefined]) {
    const { http, calls } = fixture({
      userType: async () => type,
      permissionCodes: async () => ['*'],
    });
    assert.equal((await http.status(status())).status, 403);
    assert.ok(!calls.includes('status'));
  }
  const { http, calls } = fixture({ permissionCodes: async () => [manage] });
  assert.equal((await http.status(status())).status, 403);
  assert.ok(!calls.includes('status'));
});

test('GET reports management only for an explicit grant or super-admin', async () => {
  for (const [codes, expected] of [
    [['admin.*'], false],
    [[read, 'admin.analytics.traffic.*'], false],
    [[read, manage], true],
    [['*'], true],
  ] as const) {
    const { http } = fixture({ permissionCodes: async () => [...codes] });
    assert.equal(
      (await (await http.status(status())).json()).data.canManage,
      expected
    );
  }
});

test('RBAC ceiling matcher does not let wildcard roles grant Google management', () => {
  for (const prefix of [
    'admin.*',
    'admin.analytics.*',
    'admin.analytics.traffic.*',
    'admin.analytics.traffic.google.*',
  ]) {
    assert.equal(matchPermission(manage, [prefix]), false);
  }
  assert.equal(matchPermission(manage, [manage]), true);
  assert.equal(matchPermission(manage, ['*']), true);
});

test('RBAC ceiling matcher requires an explicit Google configuration grant or super-admin', () => {
  for (const code of [
    manage,
    'admin.*',
    'admin.analytics.*',
    'admin.analytics.traffic.*',
    'admin.analytics.traffic.google.*',
  ]) {
    assert.equal(matchPermission(configure, [code]), false);
  }
  assert.equal(matchPermission(configure, [configure]), true);
  assert.equal(matchPermission(configure, ['*']), true);
});

test('GET requires read and management as well as the independent configuration grant', async () => {
  for (const [codes, statusCode, canConfigure] of [
    [[read, manage], 200, false],
    [[read, configure], 200, false],
    [[manage, configure], 403, undefined],
    [[read, manage, 'admin.analytics.traffic.google.*'], 200, false],
    [[read, manage, configure], 200, true],
    [['*'], 200, true],
  ] as const) {
    const { http } = fixture({ permissionCodes: async () => [...codes] });
    const response = await http.status(status());
    assert.equal(response.status, statusCode);
    assert.equal((await response.json()).data?.canConfigure, canConfigure);
  }
});

const manager = { permissionCodes: async () => [read, manage] };
const googleUrl = 'https://accounts.google.com/o/oauth2/v2/auth?state=fixture';

test('GET distinguishes recoverable managed status from invalid configuration', async () => {
  const { http } = fixture({
    ...manager,
    connectionStatus: async () => ({ gsc: 'reauthorize', ga4: 'invalid' }),
  });
  const response = await http.status(status());
  assert.deepEqual((await response.json()).data, {
    gsc: 'reauthorize',
    ga4: 'invalid',
    canManage: true,
    canConfigure: false,
    canSync: false,
  });
});

function mutation(
  body = '{"action":"connect","provider":"gsc"}',
  headers: HeadersInit = {},
  requestOrigin = origin
) {
  const requestHeaders = new Headers({
    cookie: browserCookie,
    origin,
    'content-type': 'application/json',
  });
  new Headers(headers).forEach((value, key) => requestHeaders.set(key, value));
  return new Request(requestOrigin + endpoint, {
    method: 'POST',
    headers: requestHeaders,
    body,
  });
}

const configurer = { permissionCodes: async () => [read, manage, configure] };
const syncer = { permissionCodes: async () => [read, sync] };

test('POST passes only validated sync arguments and the session user to the service', async () => {
  const runs: unknown[][] = [];
  const dependencies = {
    ...syncer,
    runSync: async (...args: unknown[]) => {
      runs.push(args);
      return syncStatus;
    },
  };
  const { http } = fixture(dependencies);
  const inputs = [
    { action: 'sync', provider: 'gsc' },
    { action: 'backfill', provider: 'ga4' },
    ...[0, 1, 6, 12, 24].map((hours) => ({
      action: 'schedule',
      provider: 'gsc',
      hours,
    })),
  ];
  for (const input of inputs) {
    const response = await http.mutate(mutation(JSON.stringify(input)));
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    assert.deepEqual((await response.json()).data, syncStatus);
  }
  assert.deepEqual(
    runs,
    inputs.map((input) => [
      input.provider,
      input.action,
      'user-1',
      'hours' in input ? input.hours : undefined,
    ])
  );
});

test('POST rejects malformed sync payloads before any service call', async () => {
  let runs = 0;
  const dependencies = {
    ...syncer,
    runSync: async () => {
      runs++;
      return syncStatus;
    },
  };
  const { http } = fixture(dependencies);
  for (const input of [
    { action: 'sync', provider: 'youtube' },
    { action: 'sync', provider: 'gsc', hours: 0 },
    { action: 'backfill', provider: 'ga4', hours: 12 },
    { action: 'schedule', provider: 'ga4' },
    ...[2, 1.5, -1, '6', null, true].map((hours) => ({
      action: 'schedule',
      provider: 'ga4',
      hours,
    })),
    { action: 'sync', provider: 'gsc', userId: 'not-the-session' },
    { action: 'refresh', provider: 'gsc' },
  ]) {
    assert.equal(
      (await http.mutate(mutation(JSON.stringify(input)))).status,
      400
    );
  }
  assert.equal(runs, 0);
});

test('POST requires same-origin human read and explicit sync grants, separate from connection management', async () => {
  const body = JSON.stringify({ action: 'sync', provider: 'gsc' });
  const cases: [Partial<Dependencies>, Request, number][] = [
    [{ permissionCodes: async () => [sync] }, mutation(body), 403],
    [{ permissionCodes: async () => [read] }, mutation(body), 403],
    [configurer, mutation(body), 403],
    [{ permissionCodes: async () => ['*'] }, mutation(body), 403],
    [
      {
        permissionCodes: async () => [read, 'admin.analytics.traffic.google.*'],
      },
      mutation(body),
      403,
    ],
    [{ ...syncer, userType: async () => 'api' }, mutation(body), 403],
    [syncer, mutation(body, { origin: 'https://other.example' }), 403],
    [syncer, mutation(body, { cookie: '' }), 401],
    [syncer, mutation(body, { authorization: 'Bearer fixture' }), 401],
    [syncer, mutation(), 403],
  ];
  let runs = 0;
  for (const [options, request, expected] of cases) {
    const dependencies = {
      ...options,
      runSync: async () => {
        runs++;
        return syncStatus;
      },
    };
    assert.equal(
      (await fixture(dependencies).http.mutate(request)).status,
      expected
    );
  }
  assert.equal(runs, 0);
});

test('POST hides sync service failures', async () => {
  const { http } = fixture({
    ...syncer,
    runSync: async () => {
      throw new Error('private provider detail');
    },
  });
  const response = await http.mutate(
    mutation('{"action":"sync","provider":"gsc"}')
  );
  assert.equal(response.status, 500);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual(await response.json(), {
    code: -1,
    message: 'Google sync unavailable',
  });
});

const credentials = {
  clientId: '123-fixture.apps.googleusercontent.com',
  clientSecret: 'GOCSPX-synthetic-test-fixture',
  property: 'sc-domain:site.example',
};
const configureInput = { action: 'configure', provider: 'gsc', ...credentials };

test('reuse the stored client for the site domain only with configuration access', async () => {
  const body = { action: 'configure', provider: 'gsc', useSiteDomain: true };
  let calls = 0;
  const { http } = fixture({
    ...configurer,
    configureGoogle: async (provider, input) => {
      assert.equal(provider, 'gsc');
      assert.deepEqual(input, { useSiteDomain: true });
      calls++;
    },
  });
  assert.equal((await http.mutate(mutation(JSON.stringify(body)))).status, 200);
  assert.equal(
    (
      await fixture({
        permissionCodes: async () => [read, manage],
      }).http.mutate(mutation(JSON.stringify(body)))
    ).status,
    403
  );
  assert.equal(
    (await http.mutate(mutation(JSON.stringify({ ...body, provider: 'ga4' }))))
      .status,
    400
  );
  assert.equal(calls, 1);
});

test('POST configure sends only the selected provider and fields to the service, then returns only ok', async () => {
  for (const [provider, property] of [
    ['gsc', credentials.property],
    ['ga4', '123456789'],
  ] as const) {
    const settings = { ...credentials, property };
    const configured: Parameters<Dependencies['configureGoogle']>[] = [];
    const { http } = fixture({
      ...configurer,
      configureGoogle: async (...args) => {
        configured.push(args);
      },
    });
    const response = await http.mutate(
      mutation(JSON.stringify({ ...configureInput, provider, property }))
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    assert.deepEqual(await response.json(), {
      code: 0,
      message: 'ok',
      data: { ok: true },
    });
    assert.deepEqual(configured, [[provider, settings]]);
  }
});

test('POST configure requires all grants and a same-origin human session', async () => {
  const body = JSON.stringify(configureInput);
  const cases: [Partial<Dependencies>, Request, number][] = [
    [manager, mutation(body), 403],
    [{ permissionCodes: async () => [read, configure] }, mutation(body), 403],
    [{ permissionCodes: async () => [manage, configure] }, mutation(body), 403],
    [
      { permissionCodes: async () => [read, manage, 'admin.*'] },
      mutation(body),
      403,
    ],
    [{ ...configurer, userType: async () => 'api' }, mutation(body), 403],
    [configurer, mutation(body, { origin: 'https://other.example' }), 403],
    [configurer, mutation(body, { cookie: '' }), 401],
    [configurer, mutation(body, { authorization: 'Bearer fixture' }), 401],
  ];
  let writes = 0;
  for (const [options, request, statusCode] of cases) {
    const { http } = fixture({
      ...options,
      configureGoogle: async () => {
        writes++;
      },
    });
    const response = await http.mutate(request);
    assert.equal(response.status, statusCode);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  }
  assert.equal(writes, 0);
});

test('POST configure rejects invalid fields and provider-specific property formats without saving', async () => {
  const invalid = [
    { provider: 'youtube' },
    { clientId: '' },
    { clientId: 'x'.repeat(256) },
    { clientSecret: undefined },
    { clientSecret: '\nnot-a-credential' },
    { clientSecret: 'x'.repeat(256) },
    { property: null },
    { property: 'https://site.example/subpath' },
    { property: 'https://site.example/?query' },
    { property: 'sc-domain:site.example/path' },
    { provider: 'ga4', property: 'G-12345' },
    { provider: 'ga4', property: '012345' },
    { provider: 'ga4', property: '1'.repeat(21) },
    { accessToken: 'must-not-be-accepted' },
  ];
  let writes = 0;
  const { http } = fixture({
    ...configurer,
    configureGoogle: async () => {
      writes++;
    },
  });
  for (const override of invalid) {
    const response = await http.mutate(
      mutation(JSON.stringify({ ...configureInput, ...override }))
    );
    assert.equal(response.status, 400);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    assert.ok(!(await response.text()).includes(credentials.clientSecret));
  }
  assert.equal(writes, 0);
});

test('POST bounds the actual JSON bytes even without a usable Content-Length', async () => {
  const { http } = fixture(configurer);
  for (const length of [undefined, '1', '9000']) {
    const body = JSON.stringify({
      ...configureInput,
      clientSecret: '界'.repeat(3000),
    });
    const response = await http.mutate(
      mutation(body, length ? { 'content-length': length } : {})
    );
    assert.equal(response.status, 413);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  }
});

test('POST configure does not echo credentials or upstream errors on failure', async () => {
  const { http } = fixture({
    ...configurer,
    configureGoogle: async () => {
      throw new Error(credentials.clientSecret);
    },
  });
  const response = await http.mutate(mutation(JSON.stringify(configureInput)));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    code: -1,
    message: 'Google connection unavailable',
  });
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
});

test('POST configure maps known service rejections to safe client errors', async () => {
  for (const [reason, status, message] of [
    ['invalid_google_config', 400, 'Invalid Google OAuth settings'],
    [
      'environment_connection',
      409,
      'Google OAuth settings are managed by the server environment',
    ],
    ['connection_busy', 409, 'Google connection cannot be changed right now'],
    [
      'connection_changed',
      409,
      'Google connection cannot be changed right now',
    ],
  ] as const) {
    const { http } = fixture({
      ...configurer,
      configureGoogle: async () => {
        throw new Error(reason);
      },
    });
    const response = await http.mutate(
      mutation(JSON.stringify(configureInput))
    );
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { code: -1, message });
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  }
});

test('POST connect uses a fixed callback URI and session-bound actor', async () => {
  const { http } = fixture({
    ...manager,
    appUrl: () => origin + '/some/path',
    startGoogle: async (provider, actor, redirectUri) => {
      assert.equal(provider, 'gsc');
      assert.deepEqual(JSON.parse(actor), ['user-1', 'session-1']);
      assert.equal(redirectUri, origin + endpoint + '/callback');
      return googleUrl;
    },
  });
  const response = await http.mutate(
    mutation(
      undefined,
      { 'x-forwarded-host': 'other.example' },
      'https://proxy.example'
    )
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual((await response.json()).data, { url: googleUrl });
});

test('POST disconnect calls only the selected provider', async () => {
  const { http } = fixture({
    ...manager,
    disconnectGoogle: async (provider) => assert.equal(provider, 'ga4'),
  });
  const response = await http.mutate(
    mutation('{"action":"disconnect","provider":"ga4"}')
  );
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, { ok: true });
});

test('POST reports local disconnect separately from unconfirmed Google revocation', async () => {
  for (const [reason, status, data] of [
    [
      'local_disconnect_revocation_unconfirmed',
      200,
      { ok: true, revocationUnconfirmed: true },
    ],
    ['connection_unavailable', 500, undefined],
  ] as const) {
    const { http } = fixture({
      ...manager,
      disconnectGoogle: async () => {
        throw new Error(reason);
      },
    });
    const response = await http.mutate(
      mutation('{"action":"disconnect","provider":"ga4"}')
    );
    assert.equal(response.status, status);
    const body = await response.json();
    assert.deepEqual(body.data, data);
    assert.ok(!JSON.stringify(body).includes(reason));
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  }
});

test('POST rejects missing and foreign origins even when matching a spoofed host', async () => {
  const { http } = fixture(manager);
  const missingOrigin = mutation();
  missingOrigin.headers.delete('origin');
  for (const request of [
    missingOrigin,
    mutation(undefined, { origin: 'null' }),
    mutation(
      undefined,
      { origin: 'https://other.example' },
      'https://other.example'
    ),
  ]) {
    assert.equal((await http.mutate(request)).status, 403);
  }
});

test('POST requires both permissions and rejects unsupported or malformed JSON', async () => {
  for (const codes of [[read], [manage], [read, 'admin.analytics.traffic.*']]) {
    const { http } = fixture({ permissionCodes: async () => codes });
    assert.equal((await http.mutate(mutation())).status, 403);
  }
  const { http } = fixture(manager);
  assert.equal(
    (await http.mutate(mutation('{}', { 'content-type': 'text/plain' })))
      .status,
    415
  );
  for (const body of [
    '{',
    'null',
    '{}',
    '{"action":"refresh","provider":"ga4"}',
    '{"action":"connect","provider":"youtube"}',
  ]) {
    assert.equal((await http.mutate(mutation(body))).status, 400);
  }
});

test('POST hides service failures and never returns an off-Google URL', async () => {
  for (const startGoogle of [
    async () => 'https://other.example/?state=fixture',
    async () => {
      throw new Error('private fixture detail');
    },
  ]) {
    const { http } = fixture({ ...manager, startGoogle });
    const response = await http.mutate(mutation());
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      code: -1,
      message: 'Google connection unavailable',
    });
  }
});

test('RBAC seed defines Google permissions without adding them to default staff roles', () => {
  const seed = readFileSync(
    new URL('../scripts/init-rbac.ts', import.meta.url),
    'utf8'
  );
  for (const code of [manage, configure, sync]) {
    assert.ok(seed.includes(`code: '${code}'`));
    assert.equal(seed.split(`'${code}'`).length, 2);
  }
});

function callback(
  query: string,
  headers: HeadersInit = { cookie: browserCookie }
) {
  return new Request(
    'https://proxy.example' + endpoint + '/callback?' + query,
    { headers }
  );
}

test('callback binds the same session and redirects only to the configured traffic page', async () => {
  let actor: string | undefined;
  const { http } = fixture({
    ...manager,
    startGoogle: async (_, value) => {
      actor = value;
      return googleUrl;
    },
    finishGoogle: async (params, value, redirectUri) => {
      assert.equal(params.get('code'), 'fixture-code');
      assert.equal(params.get('state'), 'fixture-state');
      assert.ok(actor);
      assert.equal(value, actor);
      assert.equal(redirectUri, origin + endpoint + '/callback');
    },
  });
  assert.equal((await http.mutate(mutation())).status, 200);
  const response = await http.callback(
    callback(
      'code=fixture-code&state=fixture-state&next=https://other.example',
      {
        cookie: browserCookie,
        host: 'other.example',
        'x-forwarded-host': 'other.example',
      }
    )
  );
  assert.equal(response.status, 303);
  assert.equal(
    response.headers.get('location'),
    origin + '/control-room/traffic?connection=success'
  );
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(await response.text(), '');
});

test('callback distinguishes stale authorization and inaccessible property', async () => {
  for (const [message, reason] of [
    ['invalid_state', 'restart'],
    ['property_unavailable', 'property'],
  ]) {
    const { http } = fixture({
      ...manager,
      finishGoogle: async () => {
        throw new Error(message);
      },
    });
    const response = await http.callback(
      callback('code=fixture&state=fixture')
    );
    assert.equal(
      response.headers.get('location'),
      origin + '/control-room/traffic?connection=error&reason=' + reason
    );
  }
});

test('callback redirects denied, malformed, and failed invocations without leaking details', async () => {
  const cases: Array<[Partial<Dependencies>, Request]> = [
    [manager, callback('code=fixture&state=fixture', {})],
    [
      manager,
      callback('code=fixture&state=fixture', {
        cookie: browserCookie,
        authorization: 'Bearer fixture',
      }),
    ],
    [{}, callback('code=fixture&state=fixture')],
    [
      { ...manager, userType: async () => 'api' },
      callback('code=fixture&state=fixture'),
    ],
    [manager, callback('code=fixture')],
    [manager, callback('code=fixture&state=fixture&state=duplicate')],
    [
      {
        ...manager,
        finishGoogle: async (params) => {
          assert.equal(params.get('error'), 'access_denied');
          // The service consumes the actor's pending state even on denial.
          throw new Error('authorization cancelled');
        },
      },
      callback('error=access_denied&state=fixture'),
    ],
    [
      {
        ...manager,
        finishGoogle: async () => {
          throw new Error('private fixture detail');
        },
      },
      callback('code=fixture&state=fixture'),
    ],
  ];
  for (const [options, request] of cases) {
    let finished = false;
    const { http } = fixture({
      ...options,
      finishGoogle: async (...args) => {
        finished = true;
        await options.finishGoogle?.(...args);
      },
    });
    const response = await http.callback(request);
    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get('location'),
      origin + '/control-room/traffic?connection=error'
    );
    assert.equal(await response.text(), '');
    assert.equal(finished, Boolean(options.finishGoogle));
  }
});

test('callback does not consume authorization data on HEAD', async () => {
  const { http } = fixture({ ...manager, finishGoogle: async () => {} });
  const request = new Request(
    origin + endpoint + '/callback?code=fixture&state=fixture',
    {
      method: 'HEAD',
      headers: { cookie: browserCookie },
    }
  );
  assert.equal((await http.callback(request)).status, 405);
});

test('concurrent mutations cannot bypass IP or user rate limits by changing cookies or IPs', async () => {
  const previous = globalThis.__minIntervalRateLimitStore;
  globalThis.__minIntervalRateLimitStore = new Map();
  try {
    let starts = 0;
    let sessions = 0;
    const { http } = fixture({
      ...manager,
      rateLimit: enforceMinIntervalRateLimit,
      readSession: async () => {
        sessions++;
        return { userId: 'same-user', sessionId: 'session-' + sessions };
      },
      startGoogle: async () => {
        starts++;
        return googleUrl;
      },
    });
    const responses = await Promise.all([
      http.mutate(mutation(undefined, { 'cf-connecting-ip': '192.0.2.1' })),
      http.mutate(
        mutation(undefined, {
          'cf-connecting-ip': '192.0.2.1',
          cookie: 'other',
        })
      ),
      http.mutate(
        mutation(undefined, {
          'cf-connecting-ip': '192.0.2.2',
          cookie: 'other',
        })
      ),
    ]);
    assert.deepEqual(
      responses.map(({ status }) => status).sort(),
      [200, 429, 429]
    );
    assert.equal(sessions, 2);
    assert.equal(starts, 1);
  } finally {
    globalThis.__minIntervalRateLimitStore = previous;
  }
});

test('configure uses the shared IP and user limits; waiting 1s permits the next connect', async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const previous = globalThis.__minIntervalRateLimitStore;
  globalThis.__minIntervalRateLimitStore = new Map();
  try {
    let saved = 0;
    let connected = 0;
    const { http, calls } = fixture({
      ...configurer,
      rateLimit: enforceMinIntervalRateLimit,
      configureGoogle: async () => {
        saved++;
      },
      startGoogle: async () => {
        connected++;
        return googleUrl;
      },
    });
    const ip = { 'cf-connecting-ip': '192.0.2.1' };
    const otherIp = { 'cf-connecting-ip': '192.0.2.2' };
    const [first, simultaneous, changedIp] = await Promise.all([
      http.mutate(mutation(JSON.stringify(configureInput), ip)),
      http.mutate(mutation(JSON.stringify(configureInput), ip)),
      http.mutate(mutation(JSON.stringify(configureInput), otherIp)),
    ]);
    assert.equal(first.status, 200);
    assert.equal(simultaneous.status, 429);
    assert.equal(changedIp.status, 429);
    assert.equal(calls.filter((call) => call === 'session').length, 2);
    assert.equal(saved, 1);

    now += 999;
    const early = await http.mutate(mutation(undefined, otherIp));
    assert.equal(early.status, 429);
    assert.equal(early.headers.get('retry-after'), '1');
    assert.match(early.headers.get('cache-control') ?? '', /no-store/);
    assert.equal(connected, 0);

    now += 1;
    const response = await http.mutate(mutation(undefined, ip));
    assert.equal(response.status, 200);
    assert.equal(connected, 1);
  } finally {
    globalThis.__minIntervalRateLimitStore = previous;
  }
});

test('sync POST limits concurrent actions by IP before auth and by user after auth', async (t) => {
  t.mock.method(Date, 'now', () => 1_000_000);
  const previous = globalThis.__minIntervalRateLimitStore;
  globalThis.__minIntervalRateLimitStore = new Map();
  try {
    let runs = 0;
    let sessions = 0;
    const { http } = fixture({
      ...syncer,
      rateLimit: enforceMinIntervalRateLimit,
      readSession: async () => ({
        userId: 'same-user',
        sessionId: `session-${++sessions}`,
      }),
      runSync: async () => {
        runs++;
        return syncStatus;
      },
    });
    const requests = [
      mutation('{"action":"sync","provider":"gsc"}', {
        'cf-connecting-ip': '192.0.2.1',
      }),
      mutation('{"action":"schedule","provider":"ga4","hours":0}', {
        'cf-connecting-ip': '192.0.2.1',
        cookie: 'other',
      }),
      mutation('{"action":"backfill","provider":"ga4"}', {
        'cf-connecting-ip': '192.0.2.2',
        cookie: 'other',
      }),
    ];
    const responses = await Promise.all(requests.map(http.mutate));
    assert.deepEqual(
      responses.map(({ status }) => status),
      [200, 429, 429]
    );
    assert.equal(sessions, 2);
    assert.equal(runs, 1);
  } finally {
    globalThis.__minIntervalRateLimitStore = previous;
  }
});

test('TanStack routes delegate GET, configure and sync on the same endpoint', async (t) => {
  const { Route: index } =
    await import('../src/routes/api/traffic-google/index');
  const { Route: callback } =
    await import('../src/routes/api/traffic-google/callback');
  assert.deepEqual(Object.keys(index.options.server?.handlers ?? {}).sort(), [
    'GET',
    'POST',
  ]);
  assert.deepEqual(Object.keys(callback.options.server?.handlers ?? {}), [
    'GET',
  ]);
  const syncState = { gsc: syncStatus, ga4: syncStatus };
  const { http } = fixture({
    permissionCodes: async () => [read, manage, configure, sync],
    getSyncStatus: async () => syncState,
    configureGoogle: async () => {},
    runSync: async () => syncStatus,
  });
  t.mock.method(googleHttp, 'status', http.status);
  t.mock.method(googleHttp, 'mutate', http.mutate);
  const handlers = index.options.server?.handlers as {
    GET(context: { request: Request }): Promise<Response>;
    POST(context: { request: Request }): Promise<Response>;
  };
  const statusResponse = await handlers.GET({ request: status() });
  const { data } = await statusResponse.json();
  assert.equal(data.canConfigure, true);
  assert.equal(data.canSync, true);
  assert.deepEqual(data.sync, syncState);
  const saveResponse = await handlers.POST({
    request: mutation(JSON.stringify(configureInput)),
  });
  assert.equal(saveResponse.status, 200);
  assert.deepEqual((await saveResponse.json()).data, { ok: true });
  const syncResponse = await handlers.POST({
    request: mutation('{"action":"sync","provider":"gsc"}'),
  });
  assert.equal(syncResponse.status, 200);
  assert.deepEqual((await syncResponse.json()).data, syncStatus);
});

test('audits Google settings and authorization without logging sync executions or private inputs', async () => {
  const entries: Parameters<Dependencies['recordSystemLog']>[0][] = [];
  const { http } = fixture({
    permissionCodes: async () => [read, manage, configure, sync],
    runSync: async () => syncStatus,
    configureGoogle: async () => {},
    startGoogle: async () => googleUrl,
    finishGoogle: async () => {},
    disconnectGoogle: async () => {
      throw new Error('local_disconnect_revocation_unconfirmed');
    },
    recordSystemLog: async (entry) => {
      entries.push(entry);
    },
  });
  for (const action of ['sync', 'backfill']) {
    const response = await http.mutate(
      mutation(JSON.stringify({ action, provider: 'gsc' }))
    );
    assert.equal(response.status, 200);
  }
  assert.deepEqual(entries, []);

  for (const input of [
    { action: 'schedule', provider: 'gsc', hours: 6 },
    configureInput,
    { action: 'connect', provider: 'gsc' },
    { action: 'disconnect', provider: 'gsc' },
  ]) {
    const response = await http.mutate(mutation(JSON.stringify(input)));
    assert.equal(response.status, 200);
  }
  const result = await http.callback(
    callback('code=fixture-private-code&state=fixture-private-state', {
      cookie: browserCookie,
    })
  );
  assert.equal(result.status, 303);
  const expected = [
    ['google_schedule_update', 'success'],
    ['google_configure', 'success'],
    ['google_connection_start', 'pending'],
    ['google_disconnect', 'warning', 'revocation_unconfirmed'],
    ['google_connection_finish', 'success'],
  ];
  assert.deepEqual(
    entries,
    expected.map(([event, level, code]) => ({
      category: 'audit',
      source: 'traffic_google',
      actorId: 'user-1',
      event,
      level,
      code,
    }))
  );
});
