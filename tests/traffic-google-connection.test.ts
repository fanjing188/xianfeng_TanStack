import assert from 'node:assert/strict';
import { before, beforeEach, test, type TestContext } from 'node:test';

const callback = 'https://example.test/api/traffic-google/callback';
const actor = JSON.stringify(['operator', 'session-one']);
const gscScope = 'https://www.googleapis.com/auth/webmasters.readonly';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const revokeUrl = 'https://oauth2.googleapis.com/revoke';
const ga4Scope = 'https://www.googleapis.com/auth/analytics.readonly';
const ga4Url =
  'https://analyticsdata.googleapis.com/v1beta/properties/12345:runReport';
const siteHost = 'example.test';
const hostHeaders = [{ name: 'hostName' }];
const hostRow = (value: string) => ({
  dimensionValues: [{ value }],
  metricValues: [{ value: '1' }],
});

// Configure a disposable local database before any application imports.
process.env.DATABASE_PROVIDER = 'sqlite';
process.env.DATABASE_URL = 'file::memory:';
process.env.DATABASE_AUTH_TOKEN = '';
process.env.VITE_APP_URL = 'https://example.test';
process.env.CONFIG_ENCRYPTION_KEY = 'isolated-test-key';
process.env.TRAFFIC_GSC_PROPERTY = 'sc-domain:example.test';
process.env.TRAFFIC_GSC_CLIENT_ID = '111-gsc.apps.googleusercontent.com';
process.env.TRAFFIC_GSC_CLIENT_SECRET = 'fixture-gsc-client-secret';
process.env.GA4_PROPERTY_ID = '12345';
process.env.GA4_CLIENT_ID = '222-ga4.apps.googleusercontent.com';
process.env.GA4_CLIENT_SECRET = 'fixture-ga4-client-secret';
delete process.env.TRAFFIC_GSC_REFRESH_TOKEN;
delete process.env.GA4_REFRESH_TOKEN;
delete process.env.TRAFFIC_GSC_REVOKE_DEDICATED_CLIENT_ID;
delete process.env.GA4_REVOKE_DEDICATED_CLIENT_ID;

const service = () => import('../src/server/traffic/google-connection');

async function searchConsoleReport(path: string) {
  const grant = await (await service()).reportCredentials('gsc');
  if (grant.status !== 'ok') return { status: grant.status };
  const { createSearchConsoleReader } =
    await import('../src/server/traffic/search-console');
  return createSearchConsoleReader({
    ...grant,
    origin: new URL(callback).origin,
  })(path);
}

async function gaReport(range: '7d', path: string) {
  const grant = await (await service()).reportCredentials('ga4');
  if (grant.status !== 'ok') return { status: grant.status };
  return (await import('../src/server/traffic/ga-report')).gaReport(
    range,
    path,
    grant
  );
}

async function googlePanel() {
  const { createGoogleHttp } =
    await import('../src/server/traffic/google-http');
  const deps = {
    ...(await service()),
    recordSystemLog: async () => {},
    appUrl: () => new URL(callback).origin,
    panelPath: () => '/admin',
    readSession: async () => ({ userId: 'operator', sessionId: 'session-one' }),
    userType: async () => 'user',
    permissionCodes: async () => [
      'admin.analytics.traffic.read',
      'admin.analytics.traffic.google.manage',
    ],
    rateLimit: () => null,
    getSyncStatus: async () => assert.fail('unexpected sync status'),
    runSync: async () => assert.fail('unexpected sync'),
  };
  const http = createGoogleHttp(deps);
  const endpoint = new URL('/api/traffic-google', callback);
  return {
    async status() {
      const response = await http.status(new Request(endpoint));
      assert.equal(response.status, 200);
      return (await response.json()).data;
    },
    async connect(provider: 'gsc' | 'ga4') {
      const response = await http.mutate(
        new Request(endpoint, {
          method: 'POST',
          headers: {
            origin: endpoint.origin,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ action: 'connect', provider }),
        })
      );
      assert.equal(response.status, 200);
      const { data } = await response.json();
      const url = new URL(callback);
      url.searchParams.set(
        'state',
        new URL(data.url).searchParams.get('state')!
      );
      url.searchParams.set('code', 'fixture-code');
      const result = await http.callback(new Request(url));
      assert.equal(
        new URL(result.headers.get('location')!).searchParams.get('connection'),
        'success'
      );
    },
  };
}

before(async () => {
  const { db } = await import('../src/core/db');
  const { sql } = await import('drizzle-orm');
  await db().run(
    sql`CREATE TABLE config (name TEXT NOT NULL UNIQUE, value TEXT)`
  );
});

beforeEach(async () => {
  const { db } = await import('../src/core/db');
  const { sql } = await import('drizzle-orm');
  await db().run(sql`DELETE FROM config`);
});

const managedClient = {
  clientId: '333-reporting-fixture.apps.googleusercontent.com',
  clientSecret: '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ecret',
};
const gscClient = { ...managedClient, property: `sc-domain:${siteHost}` };
const ga4Client = { ...managedClient, property: '12345' };

function withoutGoogleEnv(t: TestContext, provider: 'gsc' | 'ga4') {
  const prefix = provider === 'gsc' ? 'TRAFFIC_GSC' : 'GA4';
  for (const suffix of [
    provider === 'gsc' ? 'PROPERTY' : 'PROPERTY_ID',
    'CLIENT_ID',
    'CLIENT_SECRET',
    'REFRESH_TOKEN',
    'REVOKE_DEDICATED_CLIENT_ID',
  ]) {
    const key = `${prefix}_${suffix}`;
    const previous = process.env[key];
    delete process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

test('configuration diagnostics distinguish a managed GSC prefix from a domain', async (t) => {
  withoutGoogleEnv(t, 'gsc');
  const { configureGoogle, connectionStatus } = await service();
  await configureGoogle('gsc', {
    ...gscClient,
    property: `https://${siteHost}/`,
  });
  assert.equal((await connectionStatus(true)).gscType, 'prefix');
  assert.equal((await connectionStatus()).gscType, undefined);
  await configureGoogle('gsc', { useSiteDomain: true });
  assert.equal((await connectionStatus(true)).gscType, 'domain');
});

test('configures the same reporting Web client independently for both providers without exposing it', async (t) => {
  withoutGoogleEnv(t, 'gsc');
  withoutGoogleEnv(t, 'ga4');
  const { configureGoogle, connectionStatus, startGoogle, disconnectGoogle } =
    await service();
  const {
    getAllConfigs,
    getAdminConfigs,
    getCustomConfigs,
    readPrivateConfig,
  } = await import('../src/modules/config/service');
  const fetch = t.mock.method(globalThis, 'fetch', () =>
    assert.fail('configuring a Google client must be offline')
  );
  assert.deepEqual(await connectionStatus(), {
    gsc: 'missing',
    ga4: 'missing',
  });
  assert.deepEqual(
    await Promise.all([
      configureGoogle('gsc', gscClient),
      configureGoogle('ga4', ga4Client),
    ]),
    [undefined, undefined]
  );
  assert.deepEqual(await connectionStatus(), { gsc: 'ready', ga4: 'ready' });
  assert.deepEqual((await connectionStatus(true)).canEditConfiguration, {
    gsc: true,
    ga4: true,
  });
  for (const provider of ['gsc', 'ga4'] as const) {
    const name = `traffic_google_${provider}_secret` as const;
    const { stored } = await readPrivateConfig(name);
    assert.ok(stored && stored.startsWith('enc:v1:'));
    assert.ok(!stored.includes(managedClient.clientSecret));
    assert.equal(name in (await getAllConfigs()), false);
    assert.equal(name in (await getAdminConfigs()), false);
    assert.ok(!(await getCustomConfigs()).some(({ key }) => key === name));

    const url = new URL(await startGoogle(provider, actor, callback));
    assert.equal(
      (await connectionStatus(true)).canEditConfiguration?.[provider],
      false
    );
    assert.equal(url.searchParams.get('client_id'), managedClient.clientId);
    assert.equal(url.searchParams.has('client_secret'), false);
    await disconnectGoogle(provider);
    assert.equal((await connectionStatus())[provider], 'ready');
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('both reports refresh using the same private client snapshot as their grant', async (t) => {
  withoutGoogleEnv(t, 'gsc');
  withoutGoogleEnv(t, 'ga4');
  const { configureGoogle, disconnectGoogle, connectionStatus } =
    await service();
  const panel = await googlePanel();
  const path = '/pricing';
  const searchUrl = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(gscClient.property)}/searchAnalytics/query`;
  const inspectionUrl =
    'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
  const refreshed: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === tokenUrl) {
      assert.ok(init.body instanceof URLSearchParams);
      const { body } = init;
      assert.ok(body.get('client_id') === managedClient.clientId);
      assert.ok(body.get('client_secret') === managedClient.clientSecret);
      if (body.get('grant_type') === 'refresh_token') {
        const token = body.get('refresh_token');
        assert.ok(token);
        refreshed.push(token);
      } else if (refreshed.length === 0) {
        // OAuth has consumed pending state, but the exchange still holds a lock.
        await assert.rejects(
          configureGoogle('gsc', gscClient),
          /connection_busy/
        );
      }
      return Response.json({
        access_token: 'fixture-access',
        refresh_token: `fixture-refresh-${refreshed.length}`,
        token_type: 'Bearer',
        ...(body.get('grant_type') === 'authorization_code'
          ? { scope: refreshed.length === 0 ? gscScope : ga4Scope }
          : {}),
      });
    }
    if (url === searchUrl) return Response.json({});
    if (url === inspectionUrl) {
      assert.equal(JSON.parse(String(init.body)).siteUrl, gscClient.property);
      return Response.json({
        inspectionResult: { indexStatusResult: { verdict: 'PASS' } },
      });
    }
    assert.equal(url, ga4Url);
    return Response.json({
      dimensionHeaders: hostHeaders,
      rows: [hostRow(siteHost)],
    });
  });
  await configureGoogle('gsc', gscClient);
  await configureGoogle('ga4', ga4Client);
  await panel.connect('gsc');
  const search = await searchConsoleReport(path);
  assert.equal(search.status, 'ok');
  if (search.status === 'ok') assert.equal(search.inspection.status, 'ok');
  await panel.connect('ga4');
  assert.equal((await gaReport('7d', path)).status, 'ready');
  assert.deepEqual(refreshed, ['fixture-refresh-0', 'fixture-refresh-1']);
  await assert.rejects(configureGoogle('gsc', gscClient), /connection_busy/);
  // Even the same env client/property must not inherit the stored grant.
  process.env.TRAFFIC_GSC_PROPERTY = gscClient.property;
  process.env.TRAFFIC_GSC_CLIENT_ID = gscClient.clientId;
  process.env.TRAFFIC_GSC_CLIENT_SECRET = gscClient.clientSecret;
  assert.equal((await searchConsoleReport(path)).status, 'not_configured');
  assert.equal(refreshed.length, 2);
  delete process.env.TRAFFIC_GSC_PROPERTY;
  delete process.env.TRAFFIC_GSC_CLIENT_ID;
  delete process.env.TRAFFIC_GSC_CLIENT_SECRET;

  process.env.TRAFFIC_GSC_REVOKE_DEDICATED_CLIENT_ID = gscClient.clientId;
  await disconnectGoogle('gsc'); // Shared client: no Google project revocation.
  assert.equal((await searchConsoleReport(path)).status, 'not_configured');
  assert.equal((await gaReport('7d', path)).status, 'ready');
  assert.deepEqual(await connectionStatus(), {
    gsc: 'ready',
    ga4: 'connected',
  });
});

test('configuration refuses environment ownership and rejects malformed or cross-site input', async (t) => {
  const { configureGoogle, startGoogle, connectionStatus, reportCredentials } =
    await service();
  await assert.rejects(
    configureGoogle('gsc', gscClient),
    /environment_connection/
  );
  withoutGoogleEnv(t, 'gsc');
  withoutGoogleEnv(t, 'ga4');
  for (const malformed of [
    { ...gscClient, clientId: 'fake.apps.googleusercontent.com.evil.example' },
    { ...gscClient, clientSecret: 'not-a-google-web-secret' },
    { ...gscClient, property: 'sc-domain:other.example' },
    { ...gscClient, property: `https://${siteHost}/tools/` },
    { ...gscClient, property: `https://${siteHost}/?q=1` },
  ]) {
    await assert.rejects(
      configureGoogle('gsc', malformed),
      /^Error: invalid_google_config$/
    );
  }
  for (const property of ['G-12345', '0', 'properties/12345'])
    await assert.rejects(
      configureGoogle('ga4', { ...ga4Client, property }),
      /invalid_google_config/
    );

  process.env.TRAFFIC_GSC_PROPERTY = gscClient.property;
  await assert.rejects(
    configureGoogle('gsc', gscClient),
    /environment_connection/
  );
  delete process.env.TRAFFIC_GSC_PROPERTY;
  await configureGoogle('gsc', gscClient);
  process.env.TRAFFIC_GSC_REFRESH_TOKEN = 'fixture-legacy-token-only';
  assert.deepEqual(await reportCredentials('gsc'), {
    status: 'not_configured',
  });
  assert.equal((await connectionStatus()).gsc, 'missing');
  await assert.rejects(
    configureGoogle('gsc', gscClient),
    /environment_connection/
  );
  delete process.env.TRAFFIC_GSC_REFRESH_TOKEN;
  process.env.TRAFFIC_GSC_PROPERTY = gscClient.property;
  process.env.TRAFFIC_GSC_CLIENT_ID =
    '555-env-fixture.apps.googleusercontent.com';
  process.env.TRAFFIC_GSC_CLIENT_SECRET = 'fixture-legacy-secret';
  const url = new URL(await startGoogle('gsc', actor, callback));
  assert.equal(
    url.searchParams.get('client_id'),
    process.env.TRAFFIC_GSC_CLIENT_ID
  );
});

test('first concurrent configurations have exactly one winner and a pending grant blocks replacement', async (t) => {
  withoutGoogleEnv(t, 'gsc');
  const { configureGoogle, startGoogle, disconnectGoogle } = await service();
  const inputs = [
    gscClient,
    { ...gscClient, clientId: '444-other-fixture.apps.googleusercontent.com' },
  ];
  const attempts = await Promise.allSettled(
    inputs.map((input) => configureGoogle('gsc', input))
  );
  assert.equal(
    attempts.filter(({ status }) => status === 'fulfilled').length,
    1
  );
  const winner = attempts.findIndex(({ status }) => status === 'fulfilled');
  const losing = attempts[1 - winner];
  assert.ok(losing.status === 'rejected');
  assert.match(String(losing.reason), /connection_changed/);

  const url = new URL(await startGoogle('gsc', actor, callback));
  assert.equal(url.searchParams.get('client_id'), inputs[winner].clientId);
  await assert.rejects(
    configureGoogle('gsc', inputs[1 - winner]),
    /connection_busy/
  );
  await disconnectGoogle('gsc');
  await configureGoogle('gsc', inputs[1 - winner]);
  const replaced = new URL(await startGoogle('gsc', actor, callback));
  assert.equal(
    replaced.searchParams.get('client_id'),
    inputs[1 - winner].clientId
  );
});

test('a sign-in client ID is not accepted as a reporting Web client', async (t) => {
  withoutGoogleEnv(t, 'gsc');
  const { envConfigs } = await import('../src/config');
  const { db } = await import('../src/core/db');
  const { sql } = await import('drizzle-orm');
  const { configureGoogle } = await service();
  const previous = envConfigs.google_client_id;
  t.after(() => {
    if (previous === undefined) delete envConfigs.google_client_id;
    else envConfigs.google_client_id = previous;
  });
  envConfigs.google_client_id = gscClient.clientId;
  await assert.rejects(
    configureGoogle('gsc', gscClient),
    /invalid_google_config/
  );
  delete envConfigs.google_client_id;
  await db().run(
    sql`INSERT INTO config (name, value) VALUES ('google_client_id', ${gscClient.clientId})`
  );
  await assert.rejects(
    configureGoogle('gsc', gscClient),
    /invalid_google_config/
  );
});

test('starts a read-only official authorization with mandatory PKCE', async () => {
  const { startGoogle, connectionStatus } = await service();
  assert.deepEqual(await connectionStatus(), { gsc: 'ready', ga4: 'ready' });
  await assert.rejects(
    startGoogle(
      'gsc',
      actor,
      'https://other.example/api/traffic-google/callback'
    )
  );
  const url = new URL(await startGoogle('gsc', actor, callback));
  assert.equal(
    url.origin + url.pathname,
    'https://accounts.google.com/o/oauth2/v2/auth'
  );
  assert.equal(url.searchParams.get('scope'), gscScope);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('redirect_uri'), callback);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(url.searchParams.get('code_challenge') ?? '', /^[\w-]{43}$/);
  assert.match(url.searchParams.get('state') ?? '', /^gsc\.[\w-]{43}$/);
  assert.equal(url.searchParams.has('client_secret'), false);
});

test('checks the session and property, claims state once, and hides the encrypted token from config exports', async (t) => {
  const { startGoogle, finishGoogle, reportToken, connectionStatus } =
    await service();
  const {
    getAllConfigs,
    getAdminConfigs,
    getCustomConfigs,
    replaceCustomConfigs,
    saveConfigs,
  } = await import('../src/modules/config/service');
  const { db } = await import('../src/core/db');
  const { sql } = await import('drizzle-orm');
  const { createHash } = await import('node:crypto');
  const url = new URL(await startGoogle('gsc', actor, callback));
  const params = new URLSearchParams({
    state: url.searchParams.get('state')!,
    code: 'fixture-code',
  });
  let exchanges = 0;
  let probes = 0;
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init: RequestInit) => {
      assert.equal(init.redirect, 'error');
      if (input === tokenUrl) {
        exchanges++;
        assert.ok(init.body instanceof URLSearchParams);
        const body = init.body;
        assert.equal(body.get('grant_type'), 'authorization_code');
        assert.equal(body.get('code'), 'fixture-code');
        assert.equal(body.get('redirect_uri'), callback);
        assert.equal(
          createHash('sha256')
            .update(body.get('code_verifier')!)
            .digest('base64url'),
          url.searchParams.get('code_challenge')
        );
        return Response.json({
          access_token: 'fixture-access',
          refresh_token: 'fixture-refresh',
          token_type: 'Bearer',
          scope: gscScope,
        });
      }
      assert.equal(
        input,
        'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.test/searchAnalytics/query'
      );
      assert.equal(
        new Headers(init.headers).get('Authorization'),
        'Bearer fixture-access'
      );
      probes++;
      return Response.json({});
    }
  );
  await assert.rejects(
    finishGoogle(params, JSON.stringify(['operator', 'session-two']), callback)
  );
  await assert.rejects(
    finishGoogle(
      params,
      JSON.stringify(['another-operator', 'session-one']),
      callback
    )
  );
  assert.equal(exchanges, 0);
  const attempts = await Promise.allSettled([
    finishGoogle(params, actor, callback),
    finishGoogle(params, actor, callback),
  ]);
  assert.equal(
    attempts.filter(({ status }) => status === 'fulfilled').length,
    1,
    JSON.stringify(attempts)
  );
  await assert.rejects(finishGoogle(params, actor, callback));
  assert.equal(exchanges, 1);
  assert.equal(probes, 1);
  assert.equal((await reportToken('gsc'))?.refreshToken, 'fixture-refresh');
  assert.deepEqual(await connectionStatus(), {
    gsc: 'connected',
    ga4: 'ready',
  });
  const key = 'traffic_google_gsc_secret';
  const [{ value }] = await db().all(
    sql`SELECT value FROM config WHERE name = ${key}`
  );
  assert.match(value, /^enc:v1:/);
  assert.doesNotMatch(value, /fixture-refresh|session-one/);
  assert.equal(key in (await getAllConfigs()), false);
  assert.equal(key in (await getAdminConfigs()), false);
  assert.equal(
    (await getCustomConfigs()).some((entry) => entry.key === key),
    false
  );
  await assert.rejects(replaceCustomConfigs([{ key, value: 'overwrite' }]));
  await assert.rejects(
    replaceCustomConfigs([{ key: key.toUpperCase(), value: 'overwrite' }])
  );
  await saveConfigs({ [key]: 'overwrite' });
  await saveConfigs({ [key.toUpperCase()]: 'overwrite' });
  assert.equal(key.toUpperCase() in (await getAllConfigs()), false);
  assert.equal((await reportToken('gsc'))?.refreshToken, 'fixture-refresh');
});

test('disconnect cancels a callback in flight without letting it repopulate storage', async (t) => {
  const { startGoogle, finishGoogle, disconnectGoogle, reportToken } =
    await service();
  const url = new URL(await startGoogle('gsc', actor, callback));
  let reached!: () => void;
  let unblock!: () => void;
  const entered = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const blocked = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input === tokenUrl) {
      reached();
      await blocked;
      return Response.json({
        access_token: 'access',
        refresh_token: 'never-store',
        token_type: 'Bearer',
        scope: gscScope,
      });
    }
    assert.match(input, /^https:\/\/www\.googleapis\.com\/webmasters\/v3\//);
    return Response.json({});
  });
  const finishing = finishGoogle(
    new URLSearchParams({
      state: url.searchParams.get('state')!,
      code: 'second-code',
    }),
    actor,
    callback
  );
  const rejected = assert.rejects(finishing, /connection_changed/);
  await Promise.race([entered, finishing]);
  try {
    await disconnectGoogle('gsc');
    assert.equal(await reportToken('gsc'), undefined);
  } finally {
    unblock();
    await rejected;
  }
  assert.equal(await reportToken('gsc'), undefined);
});

test('GA4 rejects malformed host checks and accepts a valid empty result', async (t) => {
  const { startGoogle, finishGoogle, reportToken, connectionStatus } =
    await service();
  let report: object = {};
  let probes = 0;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input === tokenUrl)
      return Response.json({
        access_token: 'ga4-access',
        refresh_token: 'never-store',
        token_type: 'Bearer',
        scope: ga4Scope,
      });
    assert.equal(input, ga4Url);
    probes++;
    return Response.json(report);
  });
  const invalidReports = [
    {},
    { dimensionHeaders: hostHeaders, rows: [{}] },
    { dimensionHeaders: hostHeaders, rows: [hostRow('')] },
    { dimensionHeaders: hostHeaders, rows: [hostRow(`blog.${siteHost}`)] },
    { dimensionHeaders: [{ name: 'pagePath' }], rows: [hostRow(siteHost)] },
  ];
  for (const invalidReport of invalidReports) {
    report = invalidReport;
    const url = new URL(await startGoogle('ga4', actor, callback));
    await assert.rejects(
      finishGoogle(
        new URLSearchParams({
          state: url.searchParams.get('state')!,
          code: 'ga4-code',
        }),
        actor,
        callback
      ),
      /property_unavailable/
    );
    assert.equal(await reportToken('ga4'), undefined);
    assert.equal((await connectionStatus()).ga4, 'ready');
  }
  assert.equal(probes, invalidReports.length);
  report = { dimensionHeaders: hostHeaders, rows: [] };
  const url = new URL(await startGoogle('ga4', actor, callback));
  await finishGoogle(
    new URLSearchParams({
      state: url.searchParams.get('state')!,
      code: 'ga4-code',
    }),
    actor,
    callback
  );
  assert.equal((await connectionStatus()).ga4, 'connected');
});

test('GA4 is hostname-scoped and disconnect revokes only explicitly dedicated projects', async (t) => {
  const {
    startGoogle,
    finishGoogle,
    disconnectGoogle,
    reportToken,
    connectionStatus,
  } = await service();
  let revokes = 0;
  let reportRefreshes = 0;
  let reportRequests = 0;
  let revokeStatus = 200;
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init: RequestInit) => {
      if (input === tokenUrl) {
        assert.ok(init.body instanceof URLSearchParams);
        if (init.body.get('grant_type') === 'refresh_token') {
          reportRefreshes++;
          assert.equal(init.body.get('refresh_token'), 'ga4-refresh');
          assert.equal(init.body.get('scope'), ga4Scope);
          return Response.json({
            access_token: 'report-access',
            token_type: 'Bearer',
          });
        }
        return Response.json({
          access_token: 'ga4-access',
          refresh_token: 'ga4-refresh',
          token_type: 'Bearer',
          scope: ga4Scope,
        });
      }
      if (input === revokeUrl) {
        revokes++;
        assert.equal(init.redirect, 'error');
        assert.ok(init.body instanceof URLSearchParams);
        assert.equal(init.body.get('token'), 'ga4-refresh');
        assert.equal(await reportToken('ga4'), undefined);
        await assert.rejects(
          startGoogle('ga4', actor, callback),
          /connection_busy/
        );
        return new Response(null, { status: revokeStatus });
      }
      assert.equal(input, ga4Url);
      assert.equal(typeof init.body, 'string');
      const body = JSON.parse(init.body as string);
      if (
        new Headers(init.headers).get('Authorization') ===
        'Bearer report-access'
      ) {
        assert.equal(
          body.dimensionFilter.andGroup.expressions[0].filter.fieldName,
          'hostName'
        );
        reportRequests++;
        return Response.json({});
      }
      assert.deepEqual(body.dimensions, hostHeaders);
      assert.deepEqual(body.dimensionFilter.filter, {
        fieldName: 'hostName',
        stringFilter: {
          matchType: 'EXACT',
          value: siteHost,
          caseSensitive: true,
        },
      });
      return Response.json({
        dimensionHeaders: hostHeaders,
        rows: [hostRow(siteHost)],
        rowCount: 1,
      });
    }
  );
  const connect = async () => {
    const url = new URL(await startGoogle('ga4', actor, callback));
    assert.equal(url.searchParams.get('scope'), ga4Scope);
    await finishGoogle(
      new URLSearchParams({
        state: url.searchParams.get('state')!,
        code: 'ga4-code',
      }),
      actor,
      callback
    );
  };

  await connect();
  assert.equal((await gaReport('7d', '/pricing')).status, 'ready');
  assert.equal(reportRefreshes, 1);
  assert.ok(reportRequests > 0);
  await disconnectGoogle('ga4');
  assert.equal((await gaReport('7d', '/pricing')).status, 'not_configured');
  assert.equal(reportRefreshes, 1);
  assert.equal(revokes, 0);
  assert.equal(await reportToken('ga4'), undefined);

  const previousClient = process.env.TRAFFIC_GSC_CLIENT_ID!;
  process.env.GA4_REVOKE_DEDICATED_CLIENT_ID = process.env.GA4_CLIENT_ID!;
  t.after(() => {
    process.env.TRAFFIC_GSC_CLIENT_ID = previousClient;
    delete process.env.GA4_REVOKE_DEDICATED_CLIENT_ID;
  });
  process.env.TRAFFIC_GSC_CLIENT_ID =
    '222-different-client-same-project.apps.googleusercontent.com';
  await connect();
  await disconnectGoogle('ga4');
  assert.equal(revokes, 0);

  process.env.TRAFFIC_GSC_CLIENT_ID = previousClient;
  await connect();
  await disconnectGoogle('ga4');
  await disconnectGoogle('ga4');
  assert.equal(revokes, 1);
  assert.equal((await connectionStatus()).ga4, 'ready');

  await connect();
  revokeStatus = 503;
  await assert.rejects(
    disconnectGoogle('ga4'),
    /local_disconnect_revocation_unconfirmed/
  );
  assert.equal(await reportToken('ga4'), undefined);
  await disconnectGoogle('ga4');
  assert.equal(revokes, 2);
});

test('private writes refuse a whitespace-only encryption key before touching storage', async (t) => {
  const { saveConfigs } = await import('../src/modules/config/service');
  const previousKey = process.env.CONFIG_ENCRYPTION_KEY!;
  process.env.CONFIG_ENCRYPTION_KEY = '   ';
  t.after(() => {
    process.env.CONFIG_ENCRYPTION_KEY = previousKey;
  });
  const name = 'traffic_google_gsc_secret';
  await assert.rejects(
    saveConfigs({ [name]: 'synthetic-secret' }, { name, expected: undefined }),
    /requires encryption/
  );
});

test('legacy-only and unconfigured reporting work without a database or encryption', async (t) => {
  const { connectionStatus, disconnectGoogle, reportToken, startGoogle } =
    await service();
  const { envConfigs } = await import('../src/config');
  const previousUrl = envConfigs.database_url;
  envConfigs.database_url = '';
  const previousKey = process.env.CONFIG_ENCRYPTION_KEY!;
  delete process.env.CONFIG_ENCRYPTION_KEY;
  process.env.TRAFFIC_GSC_REFRESH_TOKEN = ' fixture-external-refresh ';
  t.after(() => {
    envConfigs.database_url = previousUrl;
    process.env.CONFIG_ENCRYPTION_KEY = previousKey;
    delete process.env.TRAFFIC_GSC_REFRESH_TOKEN;
  });
  const fetch = t.mock.method(globalThis, 'fetch', () =>
    assert.fail('unexpected network request')
  );
  assert.deepEqual(await connectionStatus(), {
    gsc: 'external',
    ga4: 'missing',
  });
  assert.deepEqual(await reportToken('gsc'), {
    refreshToken: 'fixture-external-refresh',
  });
  assert.equal(await reportToken('ga4'), undefined);
  await assert.rejects(disconnectGoogle('gsc'), /external_connection/);
  await assert.rejects(
    startGoogle('ga4', actor, callback),
    /connection_unavailable/
  );
  assert.equal(fetch.mock.callCount(), 0);
});

test('state expires and the OAuth denial consumes a fresh state without exchanging its code', async (t) => {
  const { startGoogle, finishGoogle } = await service();
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  const fetch = t.mock.method(globalThis, 'fetch', () =>
    assert.fail('unexpected network request')
  );
  const url = new URL(await startGoogle('gsc', actor, callback));
  const stale = new URLSearchParams({
    state: url.searchParams.get('state')!,
    code: 'expired',
  });
  clock.mock.mockImplementation(() => now + 600_000);
  await assert.rejects(finishGoogle(stale, actor, callback), /invalid_state/);

  const retry = new URL(await startGoogle('gsc', actor, callback));
  const denied = new URLSearchParams({
    state: retry.searchParams.get('state')!,
    error: 'access_denied',
  });
  await assert.rejects(
    finishGoogle(denied, actor, callback),
    /authorization_failed/
  );
  denied.delete('error');
  denied.set('code', 'replayed');
  await assert.rejects(finishGoogle(denied, actor, callback), /invalid_state/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('rejects excessive scopes and inaccessible properties before storing a new token', async (t) => {
  const { startGoogle, finishGoogle, reportToken } = await service();
  let scope = `${gscScope} https://www.googleapis.com/auth/webmasters`;
  let probes = 0;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input === tokenUrl)
      return Response.json({
        access_token: 'access',
        refresh_token: 'invalid',
        token_type: 'Bearer',
        scope,
      });
    assert.match(input, /^https:\/\/www\.googleapis\.com\/webmasters\/v3\//);
    probes++;
    return new Response(null, { status: 403 });
  });
  const finish = async () => {
    const url = new URL(await startGoogle('gsc', actor, callback));
    await finishGoogle(
      new URLSearchParams({
        state: url.searchParams.get('state')!,
        code: 'code',
      }),
      actor,
      callback
    );
  };
  await assert.rejects(finish(), /authorization_failed/);
  assert.equal(probes, 0);
  scope = gscScope;
  await assert.rejects(finish(), /property_unavailable/);
  assert.equal(probes, 1);
  assert.equal(await reportToken('gsc'), undefined);
});

test('only a complete, settings-bound expired grant is shown as reauthorize', async (t) => {
  const panel = await googlePanel();
  const { reportToken } = await service();
  const { readPrivateConfig, saveConfigs } =
    await import('../src/modules/config/service');
  const name = 'traffic_google_gsc_secret';
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input === tokenUrl)
      return Response.json({
        access_token: 'fixture-access',
        refresh_token: 'fixture-refresh',
        token_type: 'Bearer',
        scope: gscScope,
        refresh_token_expires_in: 60,
      });
    assert.match(input, /^https:\/\/www\.googleapis\.com\/webmasters\/v3\//);
    return Response.json({});
  });
  await panel.connect('gsc');
  assert.equal((await panel.status()).gsc, 'connected');
  clock.mock.mockImplementation(() => now + 60_000);
  assert.equal(await reportToken('gsc'), undefined);
  assert.deepEqual(await panel.status(), {
    gsc: 'reauthorize',
    ga4: 'ready',
    canManage: true,
    canConfigure: false,
    canSync: false,
  });

  const clientId = process.env.TRAFFIC_GSC_CLIENT_ID!;
  t.after(() => {
    process.env.TRAFFIC_GSC_CLIENT_ID = clientId;
    delete process.env.TRAFFIC_GSC_REFRESH_TOKEN;
  });
  process.env.TRAFFIC_GSC_CLIENT_ID = 'different-client';
  assert.equal((await panel.status()).gsc, 'invalid');
  process.env.TRAFFIC_GSC_CLIENT_ID = clientId;
  process.env.TRAFFIC_GSC_REFRESH_TOKEN = 'external-fixture';
  assert.equal((await panel.status()).gsc, 'external');
  delete process.env.TRAFFIC_GSC_REFRESH_TOKEN;

  const { plain } = await readPrivateConfig(name);
  const grant = JSON.parse(plain!);
  for (const damaged of [
    { ...grant, provider: 'ga4' },
    { ...grant, connection: { expiresAt: now } },
    { ...grant, pending: { expiresAt: now } },
    { ...grant, operation: { kind: 'connect' } },
  ]) {
    const { stored: expected } = await readPrivateConfig(name);
    await saveConfigs({ [name]: JSON.stringify(damaged) }, { name, expected });
    assert.equal((await panel.status()).gsc, 'invalid');
  }
});

for (const provider of ['gsc', 'ga4'] as const) {
  const report = () =>
    provider === 'gsc'
      ? searchConsoleReport('/pricing')
      : gaReport('7d', '/pricing');

  test(`${provider}: only explicit invalid_grant marks managed authorization and reconnect restores reporting`, async (t) => {
    const panel = await googlePanel();
    const scope = provider === 'gsc' ? gscScope : ga4Scope;
    const externalKey =
      provider === 'gsc' ? 'TRAFFIC_GSC_REFRESH_TOKEN' : 'GA4_REFRESH_TOKEN';
    t.after(() => {
      delete process.env[externalKey];
    });
    let authorizationCount = 0;
    let refreshCount = 0;
    let refresh = () =>
      Response.json({ error: 'invalid_grant' }, { status: 400 });
    async function request(input: string, init: RequestInit) {
      if (input === tokenUrl) {
        assert.ok(init.body instanceof URLSearchParams);
        if (init.body.get('grant_type') === 'authorization_code') {
          authorizationCount++;
          return Response.json({
            access_token: 'fixture-access',
            refresh_token: `fixture-${authorizationCount}`,
            token_type: 'Bearer',
            scope,
          });
        }
        assert.equal(init.body.get('grant_type'), 'refresh_token');
        assert.equal(
          init.body.get('refresh_token'),
          `fixture-${authorizationCount}`
        );
        refreshCount++;
        return refresh();
      }
      if (provider === 'ga4') {
        assert.equal(input, ga4Url);
        const { dimensions } = JSON.parse(String(init.body));
        return dimensions[0].name === 'hostName'
          ? Response.json({
              dimensionHeaders: hostHeaders,
              rows: [hostRow(siteHost)],
            })
          : Response.json({
              dimensionHeaders: dimensions,
              metricHeaders: [{ name: 'sessions' }],
            });
      }
      if (
        input ===
        'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect'
      )
        return Response.json({
          inspectionResult: { indexStatusResult: { verdict: 'PASS' } },
        });
      assert.match(input, /^https:\/\/www\.googleapis\.com\/webmasters\/v3\//);
      return Response.json({});
    }
    t.mock.method(globalThis, 'fetch', request);
    await panel.connect(provider);

    for (const failure of [
      () => {
        throw new TypeError('fixture network failure');
      },
      () => Response.json({ error: 'invalid_grant' }, { status: 429 }),
      () => Response.json({ error: 'invalid_grant' }, { status: 503 }),
      () => Response.json({ error: 'invalid_client' }, { status: 400 }),
      () => new Response('invalid_grant', { status: 400 }),
    ]) {
      refresh = failure;
      const before = refreshCount;
      await report();
      assert.equal(refreshCount, before + 1);
      assert.equal((await panel.status())[provider], 'connected');
    }

    refresh = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
    process.env[externalKey] = 'fixture-1';
    const beforeExternal = refreshCount;
    await report();
    assert.equal(refreshCount, beforeExternal + 1);
    assert.equal((await panel.status())[provider], 'external');
    delete process.env[externalKey];
    assert.equal((await panel.status())[provider], 'connected');
    await report();
    assert.equal((await panel.status())[provider], 'reauthorize');
    const attemptCount = refreshCount;
    assert.equal((await report()).status, 'not_configured');
    assert.equal(refreshCount, attemptCount);

    await panel.connect(provider);
    assert.equal((await panel.status())[provider], 'connected');
    refresh = () =>
      Response.json({
        access_token: 'new-access',
        token_type: 'Bearer',
        scope,
      });
    const recovered = await report();
    if ('inspection' in recovered) {
      assert.equal(recovered.performance.status, 'empty');
      assert.equal(recovered.inspection.status, 'ok');
    } else {
      assert.equal(recovered.status, 'ready');
      if (recovered.status === 'ready')
        assert.equal(recovered.sessions.status, 'empty');
    }
  });

  test(`${provider}: a late invalid_grant cannot mark a newer authorization, even with the same token`, async (t) => {
    const panel = await googlePanel();
    const scope = provider === 'gsc' ? gscScope : ga4Scope;
    const name =
      provider === 'gsc'
        ? 'traffic_google_gsc_secret'
        : 'traffic_google_ga4_secret';
    const { readPrivateConfig } = await import('../src/modules/config/service');
    const entered = Promise.withResolvers<void>();
    const blocked = Promise.withResolvers<void>();
    async function request(input: string, init: RequestInit) {
      if (input === tokenUrl) {
        assert.ok(init.body instanceof URLSearchParams);
        if (init.body.get('grant_type') === 'authorization_code')
          return Response.json({
            access_token: 'fixture-access',
            refresh_token: 'fixture-refresh',
            token_type: 'Bearer',
            scope,
          });
        assert.equal(init.body.get('refresh_token'), 'fixture-refresh');
        entered.resolve();
        await blocked.promise;
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      if (provider === 'ga4') {
        assert.equal(input, ga4Url);
        return Response.json({
          dimensionHeaders: hostHeaders,
          rows: [hostRow(siteHost)],
        });
      }
      assert.match(input, /^https:\/\/www\.googleapis\.com\/webmasters\/v3\//);
      return Response.json({});
    }
    t.mock.method(globalThis, 'fetch', request);
    await panel.connect(provider);
    const api = await service();
    const generation = async () => {
      const grant = await api.reportCredentials(provider);
      assert.equal(grant.status, 'ok');
      assert.ok(grant.generation);
      return grant.generation;
    };
    const originalGeneration = await generation();
    const attempt = new URL(await api.startGoogle(provider, actor, callback));
    const pending = (await readPrivateConfig(name)).stored;
    assert.equal(await generation(), originalGeneration);
    const old = await api.reportToken(provider);
    assert.ok(old?.onInvalidGrant);
    await old.onInvalidGrant();
    assert.ok(
      (await readPrivateConfig(name)).stored === pending,
      'grant rejection must not change the pending callback version'
    );
    await api.finishGoogle(
      new URLSearchParams({
        state: attempt.searchParams.get('state')!,
        code: 'fixture-code',
      }),
      actor,
      callback
    );
    const replacementGeneration = await generation();
    assert.notEqual(replacementGeneration, originalGeneration);
    const inFlight = report();
    try {
      await Promise.race([
        entered.promise,
        inFlight.then(() => assert.fail('expected a refresh')),
      ]);
      await panel.connect(provider);
      const newer = (await readPrivateConfig(name)).stored;
      const newerGeneration = await generation();
      assert.notEqual(newerGeneration, replacementGeneration);
      blocked.resolve();
      await inFlight;
      assert.equal((await panel.status())[provider], 'connected');
      assert.equal((await readPrivateConfig(name)).stored, newer);
      assert.equal(await generation(), newerGeneration);
    } finally {
      blocked.resolve();
      await inFlight;
    }
  });
}
