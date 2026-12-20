import { z } from 'zod';

import { hasDatabaseConfigured } from '@/core/db';
import { envConfigs } from '@/config';
import {
  PrivateConfigConflict,
  readGoogleSignInClientId,
  readPrivateConfig,
  saveConfigs,
} from '@/modules/config/service';

import { googleSiteOrigin } from './google-site';
import {
  redeemGoogleCode,
  revokeGoogleToken,
  scopes,
  secretToken,
} from './google-transport';

type Provider = 'gsc' | 'ga4';
type Status =
  | 'missing'
  | 'ready'
  | 'connected'
  | 'external'
  | 'invalid'
  | 'reauthorize';

const callbackPath = '/api/traffic-google/callback';
const authorizationUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
const stateLifetime = 10 * 60_000;
const operationLifetime = 30_000;
const providerSchema = z.enum(['gsc', 'ga4']);

const clientSchema = z.object({
  clientId: z
    .string()
    .trim()
    .max(255)
    .regex(/^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/),
  clientSecret: z
    .string()
    .trim()
    .regex(/^GOCSPX-[A-Za-z0-9_-]{1,249}$/),
  property: z.string().trim().min(1).max(255),
});
type GoogleClient = z.infer<typeof clientSchema>;

const binding = z.string().regex(/^[\w-]{43}$/);
const authorizationGenerationSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  scope: binding,
});
const connectionSchema = z.object({
  provider: providerSchema,
  client: clientSchema.optional(),
  connection: z
    .object({
      binding,
      refreshToken: secretToken,
      authorizationGeneration: authorizationGenerationSchema.optional(),
      expiresAt: z.number().optional(),
      invalidGrant: z.literal(true).optional(),
    })
    .optional(),
  pending: z
    .object({
      state: binding,
      actor: binding,
      verifier: binding,
      redirectUri: z.string(),
      binding,
      expiresAt: z.number(),
    })
    .optional(),
  operation: z
    .object({
      id: binding,
      kind: z.enum(['connect', 'revoke']),
      expiresAt: z.number(),
    })
    .optional(),
});
type RecordData = z.infer<typeof connectionSchema>;
type Connection = NonNullable<RecordData['connection']>;

function adapterValue(provider: Provider, key: string) {
  const prefix = provider === 'gsc' ? 'TRAFFIC_GSC' : 'GA4';
  const raw = process.env[`${prefix}_${key}`];
  return provider === 'gsc' ? raw?.trim() : raw;
}

function envSettings(provider: Provider) {
  const property = adapterValue(
    provider,
    provider === 'gsc' ? 'PROPERTY' : 'PROPERTY_ID'
  );
  const clientId = adapterValue(provider, 'CLIENT_ID');
  const clientSecret = adapterValue(provider, 'CLIENT_SECRET');
  const external = adapterValue(provider, 'REFRESH_TOKEN');
  return { property, clientId, clientSecret, external };
}

function propertyMatchesSite(provider: Provider, property: string) {
  const host = new URL(googleSiteOrigin()).hostname;
  return provider === 'gsc'
    ? property === `sc-domain:${host}` || property === `${googleSiteOrigin()}/`
    : /^\d{1,20}$/.test(property);
}

function hasEnvironmentConfig(env: ReturnType<typeof envSettings>) {
  return Object.values(env).some((value) => Boolean(value?.trim()));
}

function settings(provider: Provider, record?: RecordData) {
  const env = envSettings(provider);
  const fromEnv = hasEnvironmentConfig(env);
  const { property, clientId, clientSecret } =
    (fromEnv ? env : record?.client) ?? {};
  if (!property || !clientId || !clientSecret)
    return { status: 'missing' } as const;
  if (!propertyMatchesSite(provider, property))
    return { status: 'invalid' } as const;
  return {
    status: 'configured',
    clientId,
    clientSecret,
    external: env.external,
    fromEnv,
    property,
  } as const;
}
type Settings = Extract<ReturnType<typeof settings>, { status: 'configured' }>;

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

async function hashBytes(value: string) {
  return new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  );
}

async function digest(value: string) {
  return base64url(await hashBytes(value));
}

async function generationDigest(parts: string[]) {
  const bytes = await hashBytes(JSON.stringify(parts));
  return Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
}

function reportScope(provider: Provider, current: Settings) {
  return [
    'managed',
    provider,
    googleSiteOrigin(),
    current.property,
    current.clientId,
    current.clientSecret,
  ];
}

async function authorizationGeneration(scope: string[], version: string) {
  const id = await generationDigest([...scope, version]);
  return { id, scope: await generationScope(scope, id) };
}

function generationScope(scope: string[], id: string) {
  return digest(JSON.stringify([...scope, id]));
}

async function retainConnection(
  provider: Provider,
  current: Settings,
  connection: Connection | undefined,
  stored: string | null | undefined
) {
  if (!connection || connection.authorizationGeneration || !stored)
    return connection;
  // Legacy caches include the exact sealed CAS revision in their generation.
  // Freeze that generation before the first write re-encrypts the same grant.
  return {
    ...connection,
    authorizationGeneration: await authorizationGeneration(
      reportScope(provider, current),
      stored
    ),
  };
}

function nonce() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

function settingsBinding(provider: Provider, current: Settings) {
  return digest(
    JSON.stringify([
      provider,
      googleSiteOrigin(),
      envConfigs.app_url,
      current.property,
      current.clientId,
      // Preserve legacy bindings without letting grants cross config sources.
      ...(current.fromEnv ? [] : ['managed-client']),
    ])
  );
}

function key(provider: Provider) {
  return `traffic_google_${provider}_secret` as const;
}

async function read(provider: Provider) {
  const { stored, plain } = await readPrivateConfig(key(provider)).catch(() => {
    throw new Error('connection_unavailable');
  });
  let parsed: unknown;
  try {
    parsed = plain && JSON.parse(plain);
  } catch {
    return { stored, record: undefined };
  }
  const decoded = connectionSchema.safeParse(parsed);
  const record =
    decoded.success && decoded.data.provider === provider
      ? decoded.data
      : undefined;
  return { stored, record };
}

function write(record: RecordData, expected: string | null | undefined) {
  const name = key(record.provider);
  return saveConfigs(
    { [name]: JSON.stringify(record) },
    { name, expected }
  ).catch((error: unknown) => {
    if (error instanceof PrivateConfigConflict)
      throw new Error('connection_changed');
    throw new Error('connection_unavailable');
  });
}

function canStore() {
  return (
    Boolean(process.env.CONFIG_ENCRYPTION_KEY?.trim()) &&
    hasDatabaseConfigured()
  );
}

function needsReauthorization(
  connection: NonNullable<RecordData['connection']>
) {
  return (
    connection.invalidGrant === true ||
    (connection.expiresAt !== undefined && Date.now() >= connection.expiresAt)
  );
}

/** Saves an offline-validated reporting client, not a Google grant. */
export async function configureGoogle(
  provider: Provider,
  input: GoogleClient | { useSiteDomain: true }
): Promise<void> {
  if (!providerSchema.safeParse(provider).success)
    throw new Error('invalid_google_config');
  if (hasEnvironmentConfig(envSettings(provider)))
    throw new Error('environment_connection');
  if (!canStore()) throw new Error('connection_unavailable');
  const { stored, record } = await read(provider);
  if ('useSiteDomain' in input) {
    if (
      provider !== 'gsc' ||
      input.useSiteDomain !== true ||
      record?.client?.property !== `${googleSiteOrigin()}/`
    )
      throw new Error('invalid_google_config');
    input = {
      ...record.client,
      property: `sc-domain:${new URL(googleSiteOrigin()).hostname}`,
    };
  }
  const client = clientSchema.safeParse(input);
  if (
    !client.success ||
    !propertyMatchesSite(provider, client.data.property) ||
    (provider === 'ga4' && client.data.property.startsWith('0'))
  )
    throw new Error('invalid_google_config');
  if (stored !== undefined && !record)
    throw new Error('connection_unavailable');
  const now = Date.now();
  if (
    record?.connection ||
    (record?.pending && record.pending.expiresAt > now) ||
    (record?.operation && record.operation.expiresAt > now)
  ) {
    throw new Error('connection_busy');
  }
  const signIn = await readGoogleSignInClientId().catch(() => {
    throw new Error('connection_unavailable');
  });
  if (signIn?.toLowerCase() === client.data.clientId)
    throw new Error('invalid_google_config');
  await write({ provider, client: client.data }, stored);
}

type ConfigurationDiagnostics = {
  gscType?: 'domain' | 'prefix';
  canEditConfiguration: Record<Provider, boolean>;
};

async function status(
  provider: Provider,
  diagnostics?: ConfigurationDiagnostics
): Promise<Status> {
  const legacy = settings(provider);
  if (hasEnvironmentConfig(envSettings(provider))) {
    if (legacy.status !== 'configured') return legacy.status;
    if (legacy.external) return 'external';
  }
  if (!canStore()) return 'missing';
  try {
    const { stored, record } = await read(provider);
    if (stored !== undefined && !record) return 'invalid';
    const current = settings(provider, record);
    if (current.status !== 'configured') return current.status;
    const connection = record?.connection;
    if (!connection) {
      if (diagnostics && !current.fromEnv && record?.client) {
        const now = Date.now();
        diagnostics.canEditConfiguration[provider] =
          (!record.pending || record.pending.expiresAt <= now) &&
          (!record.operation || record.operation.expiresAt <= now);
        if (provider === 'gsc')
          diagnostics.gscType = current.property.startsWith('sc-domain:')
            ? 'domain'
            : 'prefix';
      }
      return 'ready';
    }
    if (connection.binding !== (await settingsBinding(provider, current)))
      return 'invalid';
    return needsReauthorization(connection) ? 'reauthorize' : 'connected';
  } catch {
    return 'invalid';
  }
}

export async function connectionStatus(
  includeType = false
): Promise<Record<Provider, Status> & Partial<ConfigurationDiagnostics>> {
  const diagnostics: ConfigurationDiagnostics | undefined = includeType
    ? { canEditConfiguration: { gsc: false, ga4: false } }
    : undefined;
  const [gsc, ga4] = await Promise.all([
    status('gsc', diagnostics),
    status('ga4', diagnostics),
  ]);
  return { gsc, ga4, ...diagnostics };
}

function validateRedirect(uri: string) {
  const app = URL.parse(envConfigs.app_url);
  if (
    !app ||
    app.username ||
    app.password ||
    (app.protocol !== 'https:' &&
      !(
        app.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(app.hostname)
      )) ||
    uri !== `${app.origin}${callbackPath}`
  )
    throw new Error('invalid_redirect');
}

/** `actor` is an opaque, unambiguous binding of authenticated user ID + session ID. */
export async function startGoogle(
  provider: Provider,
  actor: string,
  redirectUri: string
): Promise<string> {
  validateRedirect(redirectUri);
  if (!actor || actor.length > 1024) throw new Error('invalid_actor');
  if (!canStore() || adapterValue(provider, 'REFRESH_TOKEN'))
    throw new Error('connection_unavailable');
  const { stored, record } = await read(provider);
  const current = settings(provider, record);
  if (current.status !== 'configured')
    throw new Error('connection_unavailable');

  const verifier = nonce();
  const state = `${provider}.${nonce()}`;
  const [challenge, stateHash, actorHash, boundSettings] = await Promise.all([
    digest(verifier),
    digest(state),
    digest(actor),
    settingsBinding(provider, current),
  ]);
  if (record?.operation && Date.now() < record.operation.expiresAt)
    throw new Error('connection_busy');
  await write(
    {
      provider,
      client: record?.client,
      connection: await retainConnection(
        provider,
        current,
        record?.connection,
        stored
      ),
      pending: {
        verifier,
        state: stateHash,
        actor: actorHash,
        redirectUri,
        binding: boundSettings,
        expiresAt: Date.now() + stateLifetime,
      },
    },
    stored
  );
  const url = new URL(authorizationUrl);
  url.search = new URLSearchParams({
    client_id: current.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes[provider],
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  return url.href;
}

export async function finishGoogle(
  params: URLSearchParams,
  actor: string,
  redirectUri: string
): Promise<void> {
  validateRedirect(redirectUri);
  const [state, ...duplicates] = params.getAll('state');
  const match = /^(gsc|ga4)\.[\w-]{43}$/.exec(state ?? '');
  if (!match || duplicates.length || !actor || actor.length > 1024)
    throw new Error('invalid_state');
  const provider = providerSchema.parse(match[1]);
  if (!canStore() || adapterValue(provider, 'REFRESH_TOKEN'))
    throw new Error('connection_unavailable');
  const { stored, record } = await read(provider);
  const current = settings(provider, record);
  if (current.status !== 'configured')
    throw new Error('connection_unavailable');

  const [stateHash, actorHash, boundSettings] = await Promise.all([
    digest(state),
    digest(actor),
    settingsBinding(provider, current),
  ]);
  const pending = record?.pending;
  if (
    !pending ||
    pending.state !== stateHash ||
    pending.actor !== actorHash ||
    pending.redirectUri !== redirectUri ||
    pending.binding !== boundSettings ||
    Date.now() >= pending.expiresAt
  )
    throw new Error('invalid_state');

  // Consume state before sending the code. The CAS makes replay lose across instances.
  const operation = {
    id: stateHash,
    kind: 'connect',
    expiresAt: Date.now() + operationLifetime,
  } as const;
  const previous = {
    provider,
    client: record?.client,
    connection: await retainConnection(
      provider,
      current,
      record?.connection,
      stored
    ),
  };
  await write({ ...previous, operation }, stored);
  try {
    const [code, ...extraCodes] = params.getAll('code');
    if (
      params.has('error') ||
      extraCodes.length ||
      !secretToken.safeParse(code).success
    )
      throw new Error('authorization_failed');
    const token = await redeemGoogleCode(provider, current, code, pending);
    // Google can return the exact same token after another consent.
    const generation = await authorizationGeneration(
      reportScope(provider, current),
      nonce()
    );
    const latest = await read(provider);
    if (
      latest.record?.operation?.id !== operation.id ||
      Date.now() >= operation.expiresAt
    )
      throw new Error('connection_changed');
    await write(
      {
        ...previous,
        connection: {
          binding: boundSettings,
          ...token,
          authorizationGeneration: generation,
        },
      },
      latest.stored
    );
  } catch (error) {
    await release(provider, operation.id, previous);
    throw error;
  }
}

async function release(
  provider: Provider,
  id: string,
  replacement: RecordData
) {
  try {
    const latest = await read(provider);
    if (latest.record?.operation?.id === id)
      await write(replacement, latest.stored);
  } catch {
    // A DB outage cannot revive consumed state; the operation lock expires.
  }
}

function projectNumber(clientId: string) {
  return /^(\d+)-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.exec(
    clientId
  )?.[1];
}

async function safeToRevoke(provider: Provider, clientId: string) {
  // Google can revoke the grant for the entire project, not just this client.
  // Deployment must explicitly attest that this exact client belongs to a
  // dedicated project; separate client IDs alone don't establish isolation.
  if (adapterValue(provider, 'REVOKE_DEDICATED_CLIENT_ID') !== clientId)
    return false;
  const project = projectNumber(clientId);
  if (!project) return false;
  const siblingProvider = provider === 'gsc' ? 'ga4' : 'gsc';
  const sibling = adapterValue(siblingProvider, 'CLIENT_ID');
  const siblingRecord = await read(siblingProvider).catch(() => null);
  if (
    !siblingRecord ||
    (siblingRecord.stored !== undefined && !siblingRecord.record)
  )
    return false;
  const signIn = await readGoogleSignInClientId().catch(() => null);
  if (signIn === null) return false;
  return [sibling, siblingRecord.record?.client?.clientId, signIn].every(
    (id) => {
      if (!id) return true;
      const otherProject = projectNumber(id);
      return otherProject !== undefined && otherProject !== project;
    }
  );
}

/** Always forget a managed grant locally; only dedicated projects are revoked remotely. */
export async function disconnectGoogle(provider: Provider): Promise<void> {
  if (adapterValue(provider, 'REFRESH_TOKEN'))
    throw new Error('external_connection');
  if (!hasDatabaseConfigured()) return;
  const { stored, record } = await read(provider);
  if (stored === undefined) return;
  if (!canStore()) throw new Error('connection_unavailable');
  const busy = record?.operation && Date.now() < record.operation.expiresAt;
  if (busy && record.operation?.kind === 'revoke') return;
  if (record && !record.connection && !record.pending && !record.operation)
    return;

  const current = settings(provider, record);
  const connection = record?.connection;
  const revoke =
    !busy &&
    current.status === 'configured' &&
    connection &&
    connection.binding === (await settingsBinding(provider, current)) &&
    (await safeToRevoke(provider, current.clientId));
  const operation = revoke
    ? ({
        id: nonce(),
        kind: 'revoke',
        expiresAt: Date.now() + operationLifetime,
      } as const)
    : undefined;
  // Clear connection/pending first; in-flight completion loses its claim.
  const disconnected = { provider, client: record?.client };
  await write({ ...disconnected, operation }, stored);
  if (operation && connection) {
    try {
      await revokeGoogleToken(connection.refreshToken);
    } finally {
      await release(provider, operation.id, disconnected);
    }
  }
}

type ReportToken = {
  refreshToken: string;
  onInvalidGrant?: () => Promise<void>;
};

type ReportCredentials =
  | { status: 'not_configured' | 'invalid_config' }
  | ({ status: 'ok'; generation?: string } & GoogleClient & ReportToken);

/** Server-only: resolve client, property and grant from one source and revision. */
export async function reportCredentials(
  provider: Provider
): Promise<ReportCredentials> {
  const external = adapterValue(provider, 'REFRESH_TOKEN');
  if (external) {
    const current = settings(provider);
    if (current.status === 'invalid') return { status: 'invalid_config' };
    if (current.status !== 'configured') return { status: 'not_configured' };
    return {
      status: 'ok',
      clientId: current.clientId,
      clientSecret: current.clientSecret,
      property: current.property,
      refreshToken: external,
    };
  }
  if (!canStore()) return { status: 'not_configured' };
  try {
    const { stored, record } = await read(provider);
    const current = settings(provider, record);
    const connection = record?.connection;
    if (
      current.status !== 'configured' ||
      current.external ||
      !stored ||
      !record ||
      !connection ||
      connection.binding !== (await settingsBinding(provider, current)) ||
      needsReauthorization(connection)
    )
      return { status: 'not_configured' };

    const scope = reportScope(provider, current);
    const savedGeneration = connection.authorizationGeneration;
    const retained =
      savedGeneration ?? (await authorizationGeneration(scope, stored));
    // Environment-backed managed clients may change credentials independently.
    const generation =
      !savedGeneration ||
      retained.scope === (await generationScope(scope, retained.id))
        ? retained.id
        : await generationDigest([
            'managed-scope-change',
            ...scope,
            retained.id,
          ]);
    return {
      status: 'ok',
      clientId: current.clientId,
      clientSecret: current.clientSecret,
      property: current.property,
      refreshToken: connection.refreshToken,
      generation,
      async onInvalidGrant() {
        try {
          const latest = settings(provider, record);
          if (
            latest.status !== 'configured' ||
            latest.external ||
            latest.clientSecret !== current.clientSecret ||
            !canStore() ||
            connection.binding !== (await settingsBinding(provider, latest)) ||
            (record.pending && Date.now() < record.pending.expiresAt) ||
            (record.operation && Date.now() < record.operation.expiresAt)
          )
            return;
          // CAS rejects a newer authorization even if Google reused the token.
          await write(
            {
              ...record,
              connection: {
                ...connection,
                authorizationGeneration: retained,
                invalidGrant: true,
              },
            },
            stored
          );
        } catch {
          // A concurrent change or unavailable storage must not change the report error.
        }
      },
    };
  } catch {
    return { status: 'not_configured' };
  }
}

/** Token-only compatibility for existing callers. Reports must use reportCredentials. */
export async function reportToken(
  provider: Provider
): Promise<ReportToken | undefined> {
  const external = adapterValue(provider, 'REFRESH_TOKEN');
  if (external) return { refreshToken: external };
  const grant = await reportCredentials(provider);
  if (grant.status === 'ok') {
    const { refreshToken, onInvalidGrant } = grant;
    return { refreshToken, onInvalidGrant };
  }
}
