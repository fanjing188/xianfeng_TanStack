import { z } from 'zod';

import {
  matchPermission,
  TRAFFIC_GOOGLE_CONFIGURE_PERMISSION,
  TRAFFIC_GOOGLE_MANAGE_PERMISSION,
  TRAFFIC_GOOGLE_SYNC_PERMISSION,
} from '@/core/auth/rbac';
import { getAdminPanelPath } from '@/config/admin-panel';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData, respErr } from '@/lib/resp';

import { googleSiteOrigin } from './google-site';

const readPermission = 'admin.analytics.traffic.read';
const callbackPath = '/api/traffic-google/callback';
const maxMutationBytes = 8 * 1024;
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};

type Provider = 'gsc' | 'ga4';
type ConnectionStatus = typeof import('./google-connection').connectionStatus;
type ConnectionDiagnostics = Awaited<ReturnType<ConnectionStatus>> & {
  canEditConfiguration?: Record<Provider, boolean>;
};
type GetSyncStatus = typeof import('./google-sync').getSyncStatus;
type RunSync = typeof import('./google-sync').runSync;
const providerSchema = z.enum(['gsc', 'ga4']);
const syncMutation = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.enum(['sync', 'backfill']),
    provider: providerSchema,
  }),
  z.strictObject({
    action: z.literal('schedule'),
    provider: providerSchema,
    hours: z.literal([0, 1, 6, 12, 24]),
  }),
]);
const configuration = z.strictObject({
  action: z.literal('configure'),
  provider: providerSchema,
  clientId: z.string().regex(/^[\x21-\x7e]{1,255}$/),
  clientSecret: z.string().regex(/^[\x21-\x7e]{1,255}$/),
  property: z.string().min(1).max(255),
});
type GoogleSettings = Omit<
  z.infer<typeof configuration>,
  'action' | 'provider'
>;
type SessionIdentity = { userId: string; sessionId: string };
type GoogleAudit = {
  category: 'audit';
  source: 'traffic_google';
  event: string;
  level: 'success' | 'pending' | 'warning' | 'error';
  actorId: string;
  code?: string;
};
type Dependencies = {
  appUrl(): string | Promise<string>;
  panelPath(): string;
  readSession(headers: Headers): Promise<SessionIdentity | null>;
  userType(userId: string): Promise<string | undefined>;
  permissionCodes(userId: string): Promise<string[]>;
  rateLimit: typeof enforceMinIntervalRateLimit;
  connectionStatus(includeDiagnostics: boolean): Promise<ConnectionDiagnostics>;
  getSyncStatus: GetSyncStatus;
  runSync: RunSync;
  recordSystemLog(input: GoogleAudit): Promise<void>;
  startGoogle(
    provider: Provider,
    actor: string,
    redirectUri: string
  ): Promise<string>;
  finishGoogle(
    params: URLSearchParams,
    actor: string,
    redirectUri: string
  ): Promise<void>;
  disconnectGoogle(provider: Provider): Promise<void>;
  configureGoogle(
    provider: Provider,
    settings: GoogleSettings | { useSiteDomain: true }
  ): Promise<void>;
};

function error(message: string, status: number) {
  return respErr(message, { status, headers });
}

function oauthActor({ userId, sessionId }: SessionIdentity) {
  return JSON.stringify([userId, sessionId]);
}

function isMutation(
  value: unknown
): value is { action: 'connect' | 'disconnect'; provider: Provider } {
  if (!value || typeof value !== 'object') return false;
  const { action, provider } = value as Record<string, unknown>;
  return (
    (action === 'connect' || action === 'disconnect') &&
    (provider === 'gsc' || provider === 'ga4')
  );
}

async function readMutation(
  request: Request
): Promise<{ input: unknown } | Response> {
  if (Number(request.headers.get('content-length')) > maxMutationBytes) {
    return error('Request too large', 413);
  }
  const reader = request.body?.getReader();
  if (!reader) return error('Invalid JSON', 400);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let body = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxMutationBytes) {
        void reader.cancel().catch(() => {});
        return error('Request too large', 413);
      }
      body += decoder.decode(value, { stream: true });
    }
    return { input: JSON.parse(body + decoder.decode()) };
  } catch {
    void reader.cancel().catch(() => {});
    return error('Invalid JSON', 400);
  } finally {
    reader.releaseLock();
  }
}

function hasValidPropertyFormat(provider: Provider, property: string) {
  if (provider === 'ga4') return /^[1-9]\d{0,19}$/.test(property);
  // The service must also bind a syntactically valid property to this site.
  if (/^sc-domain:[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i.test(property)) return true;
  const url = URL.parse(property);
  return url?.protocol === 'https:' && property === `${url.origin}/`;
}

export function createGoogleHttp(deps: Dependencies) {
  function audit(
    event:
      | 'google_configure'
      | 'google_schedule_update'
      | 'google_disconnect'
      | 'google_connection_start'
      | 'google_connection_finish',
    actorId: string,
    level: 'success' | 'pending' | 'warning' | 'error' = 'success',
    code?:
      | 'google_write_failed'
      | 'revocation_unconfirmed'
      | 'property_unavailable'
  ) {
    return deps.recordSystemLog({
      category: 'audit',
      source: 'traffic_google',
      event,
      level,
      actorId,
      code,
    });
  }

  async function authorize(
    request: Request,
    mode: 'read' | 'mutation' | 'callback' = 'read'
  ) {
    const keyPrefix = 'traffic-google';
    const ipLimit = deps.rateLimit(request, { intervalMs: 250, keyPrefix });
    if (ipLimit) return ipLimit;

    if (request.headers.has('authorization')) return error('Unauthorized', 401);
    const cookie = request.headers.get('cookie');
    const session = await deps.readSession(
      new Headers(cookie ? { cookie } : {})
    );
    if (!session?.userId || !session.sessionId)
      return error('Unauthorized', 401);

    const userLimit = deps.rateLimit(request, {
      intervalMs: mode === 'read' ? 500 : 1000,
      keyPrefix,
      extraKey: session.userId,
    });
    if (userLimit) return userLimit;

    if ((await deps.userType(session.userId)) !== 'user')
      return error('Forbidden', 403);
    const codes = await deps.permissionCodes(session.userId);
    const canManage = matchPermission(TRAFFIC_GOOGLE_MANAGE_PERMISSION, codes);
    const canSync = matchPermission(TRAFFIC_GOOGLE_SYNC_PERMISSION, codes);
    if (
      !matchPermission(readPermission, codes) ||
      (mode === 'callback' && !canManage) ||
      (mode === 'mutation' && !canManage && !canSync)
    ) {
      return error('Forbidden', 403);
    }
    const canConfigure =
      canManage && matchPermission(TRAFFIC_GOOGLE_CONFIGURE_PERMISSION, codes);
    return { session, canManage, canConfigure, canSync };
  }

  return {
    async status(request: Request) {
      try {
        const auth = await authorize(request);
        if (auth instanceof Response) return auth;
        const { gsc, ga4, gscType, canEditConfiguration } =
          await deps.connectionStatus(auth.canConfigure);
        // Optional sync storage (for example before migration) must not take
        // down connection management or expose database errors.
        let sync: Awaited<ReturnType<GetSyncStatus>> | undefined;
        if (auth.canSync) {
          try {
            sync = await deps.getSyncStatus();
          } catch {
            // Leave sync absent rather than making up a status.
          }
        }
        return respData(
          {
            gsc,
            ga4,
            gscType:
              auth.canConfigure &&
              (gscType === 'domain' || gscType === 'prefix')
                ? gscType
                : undefined,
            canManage: auth.canManage,
            canConfigure: auth.canConfigure,
            canEditConfiguration: auth.canConfigure
              ? {
                  gsc: gsc === 'ready' && canEditConfiguration?.gsc === true,
                  ga4: ga4 === 'ready' && canEditConfiguration?.ga4 === true,
                }
              : undefined,
            canSync: auth.canSync,
            sync,
          },
          { headers }
        );
      } catch {
        return error('Google connection unavailable', 500);
      }
    },
    async mutate(request: Request) {
      try {
        const origin = googleSiteOrigin(await deps.appUrl());
        if (request.headers.get('origin') !== origin) {
          return error('Same-origin request required', 403);
        }
        const auth = await authorize(request, 'mutation');
        if (auth instanceof Response) return auth;
        if (
          request.headers
            .get('content-type')
            ?.split(';', 1)[0]
            ?.trim()
            .toLowerCase() !== 'application/json'
        ) {
          return error('Expected application/json', 415);
        }
        const body = await readMutation(request);
        if (body instanceof Response) return body;
        const { input } = body;
        const action =
          input && typeof input === 'object' && 'action' in input
            ? input.action
            : undefined;
        if (
          action === 'sync' ||
          action === 'schedule' ||
          action === 'backfill'
        ) {
          if (!auth.canSync) return error('Forbidden', 403);
          const parsed = syncMutation.safeParse(input);
          if (!parsed.success)
            return error('Invalid Google sync settings', 400);
          const sync = parsed.data;
          try {
            const status = await deps.runSync(
              sync.provider,
              sync.action,
              auth.session.userId,
              sync.action === 'schedule' ? sync.hours : undefined
            );
            // Sync and backfill executions already have a task run.
            if (sync.action === 'schedule')
              await audit('google_schedule_update', auth.session.userId);
            return respData(status, { headers });
          } catch {
            if (sync.action === 'schedule')
              await audit(
                'google_schedule_update',
                auth.session.userId,
                'error',
                'google_write_failed'
              );
            return error('Google sync unavailable', 500);
          }
        }
        if (action === 'configure') {
          if (!auth.canConfigure) return error('Forbidden', 403);
          const parsed = configuration
            .or(
              z.strictObject({
                action: z.literal('configure'),
                provider: z.literal('gsc'),
                useSiteDomain: z.literal(true),
              })
            )
            .safeParse(input);
          if (!parsed.success)
            return error('Invalid Google OAuth settings', 400);
          const { provider, action: _action, ...settings } = parsed.data;
          if (
            'property' in settings &&
            !hasValidPropertyFormat(provider, settings.property)
          ) {
            return error('Invalid Google OAuth settings', 400);
          }
          try {
            await deps.configureGoogle(provider, settings);
          } catch (cause) {
            await audit(
              'google_configure',
              auth.session.userId,
              'error',
              'google_write_failed'
            );
            if (cause instanceof Error) {
              switch (cause.message) {
                case 'invalid_google_config':
                  return error('Invalid Google OAuth settings', 400);
                case 'environment_connection':
                  return error(
                    'Google OAuth settings are managed by the server environment',
                    409
                  );
                case 'connection_busy':
                case 'connection_changed':
                  return error(
                    'Google connection cannot be changed right now',
                    409
                  );
              }
            }
            throw cause;
          }
          await audit('google_configure', auth.session.userId);
          return respData({ ok: true }, { headers });
        }
        if (!isMutation(input)) return error('Invalid action or provider', 400);
        if (!auth.canManage) return error('Forbidden', 403);

        if (input.action === 'disconnect') {
          try {
            await deps.disconnectGoogle(input.provider);
          } catch (cause) {
            // This service error is emitted only after the local grant is cleared.
            if (
              cause instanceof Error &&
              cause.message === 'local_disconnect_revocation_unconfirmed'
            ) {
              await audit(
                'google_disconnect',
                auth.session.userId,
                'warning',
                'revocation_unconfirmed'
              );
              return respData(
                { ok: true, revocationUnconfirmed: true },
                { headers }
              );
            }
            await audit(
              'google_disconnect',
              auth.session.userId,
              'error',
              'google_write_failed'
            );
            throw cause;
          }
          await audit('google_disconnect', auth.session.userId);
          return respData({ ok: true }, { headers });
        }
        try {
          const url = await deps.startGoogle(
            input.provider,
            oauthActor(auth.session),
            origin + callbackPath
          );
          const destination = new URL(url);
          if (
            destination.origin !== 'https://accounts.google.com' ||
            !['/o/oauth2/auth', '/o/oauth2/v2/auth'].includes(
              destination.pathname
            ) ||
            destination.username ||
            destination.password
          ) {
            throw new Error('invalid_google_destination');
          }
          await audit(
            'google_connection_start',
            auth.session.userId,
            'pending'
          );
          return respData({ url }, { headers });
        } catch {
          await audit(
            'google_connection_start',
            auth.session.userId,
            'error',
            'google_write_failed'
          );
          return error('Google connection unavailable', 500);
        }
      } catch {
        return error('Google connection unavailable', 500);
      }
    },
    async callback(request: Request) {
      if (request.method !== 'GET') return error('Method not allowed', 405);

      let target: URL;
      try {
        target = new URL(googleSiteOrigin(await deps.appUrl()));
        target.pathname = deps.panelPath() + '/traffic';
      } catch {
        // No safe destination: do not fall back to the request host.
        return error('Google connection unavailable', 500);
      }

      const go = (
        result: 'success' | 'error',
        reason?: 'restart' | 'property'
      ) => {
        target.searchParams.set('connection', result);
        if (reason) target.searchParams.set('reason', reason);
        return new Response(null, {
          status: 303,
          headers: { ...headers, Location: target.href },
        });
      };
      try {
        const auth = await authorize(request, 'callback');
        if (auth instanceof Response) return go('error');

        const params = new URL(request.url).searchParams;
        const [state, ...duplicates] = params.getAll('state');
        if (!state || duplicates.length) return go('error');
        // The service owns the one-time state, including cancelled attempts.
        try {
          await deps.finishGoogle(
            params,
            oauthActor(auth.session),
            target.origin + callbackPath
          );
        } catch (cause) {
          // Invalid state never reaches a grant write. Log only fixed codes.
          if (cause instanceof Error) {
            if (cause.message === 'invalid_state')
              return go('error', 'restart');
            if (cause.message === 'property_unavailable') {
              await audit(
                'google_connection_finish',
                auth.session.userId,
                'warning',
                'property_unavailable'
              );
              return go('error', 'property');
            }
          }
          await audit(
            'google_connection_finish',
            auth.session.userId,
            'error',
            'google_write_failed'
          );
          return go('error');
        }
        await audit('google_connection_finish', auth.session.userId);
        return go('success');
      } catch {
        return go('error');
      }
    },
  };
}

// Keep DB/auth/OAuth imports out of the isolated HTTP fixture. The production
// session adapter forwards only cookies and projects IDs, never a session token.
export const googleHttp = createGoogleHttp({
  appUrl: async () => (await import('@/config')).envConfigs.app_url,
  panelPath: getAdminPanelPath,
  rateLimit: enforceMinIntervalRateLimit,
  async readSession(headers) {
    if (!headers.has('cookie')) return null;
    const { getAuth } = await import('@/core/auth');
    const session = await getAuth().api.getSession({
      headers,
      query: { disableCookieCache: true },
    });
    if (!session?.user || session.session?.userId !== session.user.id)
      return null;
    return { userId: session.user.id, sessionId: session.session.id };
  },
  async userType(userId) {
    const [{ db }, { user }, { eq }] = await Promise.all([
      import('@/core/db'),
      import('@/config/db/schema'),
      import('drizzle-orm'),
    ]);
    const [account] = await db()
      .select({ type: user.type })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);
    return account?.type;
  },
  async permissionCodes(userId) {
    const { getUserPermissionCodes } = await import('@/modules/rbac/service');
    return getUserPermissionCodes(userId);
  },
  async connectionStatus(includeType) {
    return (await import('./google-connection')).connectionStatus(includeType);
  },
  async getSyncStatus() {
    return (await import('./google-sync')).getSyncStatus();
  },
  async runSync(...args) {
    return (await import('./google-sync')).runSync(...args);
  },
  async recordSystemLog(input) {
    const { recordSystemLog } = await import('@/server/system-log');
    await recordSystemLog(input);
  },
  async startGoogle(...args) {
    return (await import('./google-connection')).startGoogle(...args);
  },
  async finishGoogle(...args) {
    return (await import('./google-connection')).finishGoogle(...args);
  },
  async disconnectGoogle(...args) {
    return (await import('./google-connection')).disconnectGoogle(...args);
  },
  async configureGoogle(...args) {
    return (await import('./google-connection')).configureGoogle(...args);
  },
});
