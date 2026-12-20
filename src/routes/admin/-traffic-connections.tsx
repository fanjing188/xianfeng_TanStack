import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { useConfirm } from '@/hooks/use-confirm';
import { Button, buttonVariants } from '@/components/ui/button';

import {
  googleTrafficEndpoint as endpoint,
  TrafficGoogleForm,
  type GoogleTrafficProvider as Provider,
} from './-traffic-google-form';
import { TrafficSync, type SyncAction, type SyncStatus } from './-traffic-sync';

const connectionKey = ['traffic-google-connections'] as const;
const providerReportKeys = {
  gsc: ['traffic-search-console'],
  ga4: ['admin-traffic-ga'],
} as const;
const reportKeys = Object.values(providerReportKeys);
const providers = ['gsc', 'ga4'] as const satisfies readonly Provider[];
type ConnectionState =
  | 'missing'
  | 'ready'
  | 'connected'
  | 'external'
  | 'reauthorize'
  | 'invalid';
type ConnectionStatus = Record<Provider, ConnectionState> & {
  canManage: boolean;
  canConfigure?: boolean;
  canEditConfiguration?: Record<Provider, boolean>;
  canSync?: boolean;
  sync?: Record<Provider, SyncStatus>;
};
type ConnectionAction = {
  action: 'connect' | 'disconnect';
  provider: Provider;
};

const stateLabels = {
  missing: m['admin.traffic.connections.missing'],
  ready: m['admin.traffic.connections.ready'],
  connected: m['admin.traffic.connections.connected'],
  external: m['admin.traffic.connections.external'],
  reauthorize: m['admin.traffic.connections.expired'],
  invalid: m['admin.traffic.connections.invalid'],
} satisfies Record<ConnectionState, () => string>;

const sourceClass = 'min-w-0 space-y-1 rounded-lg border p-3';
const descriptionClass = 'text-sm text-muted-foreground';
const connectedClass =
  'inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300';

function isConnected(state: ConnectionState) {
  return state === 'connected' || state === 'external';
}

function authorizeAtGoogle(value: unknown) {
  if (typeof value !== 'string')
    throw new Error('invalid_google_authorization_url');
  const url = new URL(value);
  if (
    url.origin !== 'https://accounts.google.com' ||
    url.pathname !== '/o/oauth2/v2/auth' ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error('invalid_google_authorization_url');
  }
  window.location.assign(url.href);
}

export function TrafficConnections() {
  const titleId = useId();
  const client = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [callback, setCallback] = useState<'success' | 'error' | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [configuration, setConfiguration] = useState<{
    provider: Provider;
    origin: string;
    editing: boolean;
  } | null>(null);
  const [credentialsSaved, setCredentialsSaved] = useState(false);
  const runningSyncs = useRef(new Set<Provider>());
  const syncMutation = useMutation({
    retry: false,
    mutationFn: (input: SyncAction) => apiPost<SyncStatus>(endpoint, input),
    onSuccess: async (status, { provider, action }) => {
      await client.cancelQueries({ queryKey: connectionKey, exact: true });
      client.setQueryData<ConnectionStatus>(connectionKey, (previous) =>
        previous?.sync
          ? { ...previous, sync: { ...previous.sync, [provider]: status } }
          : previous
      );
      if (
        action !== 'schedule' &&
        (status.state === 'success' || status.state === 'partial')
      ) {
        runningSyncs.current.delete(provider);
        void client.invalidateQueries({
          queryKey: providerReportKeys[provider],
        });
      } else if (status.state === 'running') {
        runningSyncs.current.add(provider);
      }
      // Leave time before reading back the shared, rate-limited endpoint.
      await new Promise<void>((resolve) => setTimeout(resolve, 1000));
      await client.invalidateQueries({ queryKey: connectionKey, exact: true });
    },
  });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('connection');
    setReason(params.get('reason'));
    if (result === 'success' || result === 'error') setCallback(result);
  }, []);
  const query = useQuery({
    queryKey: connectionKey,
    queryFn: async ({ signal }) => {
      const status = await apiGet<ConnectionStatus>(endpoint, {
        signal,
        cache: 'no-store',
      });
      if (
        !status ||
        !providers.every((provider) =>
          Object.hasOwn(stateLabels, status[provider])
        )
      ) {
        throw new Error('google_connection_unavailable');
      }
      return status;
    },
    retry: (count, error) =>
      count === 0 && error instanceof ApiError && error.httpStatus === 429,
    retryDelay: 1000,
    // A native file picker can return focus before a configuration request.
    refetchOnWindowFocus: configuration === null && !syncMutation.isPending,
    refetchOnReconnect: configuration === null && !syncMutation.isPending,
    refetchInterval: ({ state }) =>
      configuration === null &&
      !syncMutation.isPending &&
      providers.some(
        (provider) =>
          state.data &&
          isConnected(state.data[provider]) &&
          state.data.sync?.[provider]?.state === 'running'
      )
        ? 3000
        : false,
  });
  const connectionData = query.data;
  useEffect(() => {
    if (!connectionData) return;
    for (const provider of providers) {
      const status = connectionData.sync?.[provider];
      if (
        isConnected(connectionData[provider]) &&
        status?.state === 'running'
      ) {
        runningSyncs.current.add(provider);
      } else if (
        runningSyncs.current.delete(provider) &&
        isConnected(connectionData[provider]) &&
        (status?.state === 'success' || status?.state === 'partial')
      ) {
        void client.invalidateQueries({
          queryKey: providerReportKeys[provider],
        });
      }
    }
  }, [client, connectionData]);
  const canConfigure =
    query.data?.canManage === true && query.data.canConfigure === true;
  const activeConfiguration =
    query.isSuccess &&
    canConfigure &&
    configuration &&
    (configuration.editing
      ? query.data[configuration.provider] === 'ready' &&
        query.data.canEditConfiguration?.[configuration.provider] === true
      : query.data[configuration.provider] === 'missing')
      ? configuration
      : null;

  async function readConfigurationStatus() {
    setCredentialsSaved(true);
    // Don't race the shared endpoint's rate limit with the status readback.
    await new Promise<void>((resolve) => setTimeout(resolve, 1000));
    await client.invalidateQueries({
      queryKey: connectionKey,
      exact: true,
      refetchType: 'all',
    });
    setConfiguration(null);
  }

  const mutation = useMutation({
    retry: false,
    mutationFn: async (input: ConnectionAction) => {
      if (input.action === 'connect') {
        const result = await apiPost<{ url: string }>(endpoint, input);
        authorizeAtGoogle(result?.url);
        return;
      }
      const result = await apiPost<{ ok: true; revocationUnconfirmed?: true }>(
        endpoint,
        input
      );
      if (result?.ok !== true) throw new Error('disconnect_unconfirmed');

      await Promise.all(
        reportKeys.map((queryKey) =>
          client.cancelQueries({ queryKey }, { revert: false })
        )
      );
      for (const queryKey of reportKeys) {
        client.removeQueries({ queryKey, type: 'inactive' });
        // An open report must stop displaying its old data as well.
        void client.resetQueries({ queryKey, type: 'active' });
      }
      await client.invalidateQueries({
        queryKey: connectionKey,
        exact: true,
        refetchType: 'all',
      });
      return {
        disconnectedProvider: input.provider,
        revocationUnconfirmed: result.revocationUnconfirmed === true,
      };
    },
  });
  const disconnectResult = mutation.data;
  const busy =
    mutation.isPending ||
    syncMutation.isPending ||
    activeConfiguration !== null;
  const disconnected =
    disconnectResult &&
    query.isSuccess &&
    query.data[disconnectResult.disconnectedProvider] === 'ready';

  function requestSync(input: SyncAction) {
    const latest = client.getQueryState<ConnectionStatus>(connectionKey);
    if (
      !busy &&
      latest?.status === 'success' &&
      latest.data?.canSync === true &&
      isConnected(latest.data[input.provider]) &&
      latest.data.sync?.[input.provider].state !== 'running'
    ) {
      syncMutation.mutate(input);
    }
  }

  async function backfill(provider: Provider) {
    if (
      await confirm({
        title: m['admin.traffic.connections.sync.backfill'](),
        description: m['admin.traffic.connections.sync.backfillDescription'](),
        confirmLabel: m['admin.traffic.connections.sync.backfillConfirm'](),
      })
    ) {
      requestSync({ action: 'backfill', provider });
    }
  }

  async function disconnect(provider: Provider, title: string) {
    const confirmed = await confirm({
      title,
      description: m['admin.traffic.connections.disconnectDescription'](),
      confirmLabel: m['admin.traffic.connections.disconnect'](),
      destructive: true,
    });
    if (!confirmed) return;
    const latest = client.getQueryState<ConnectionStatus>(connectionKey);
    if (
      latest?.status === 'success' &&
      latest.data?.canManage === true &&
      latest.data[provider] === 'connected'
    ) {
      mutation.mutate({ action: 'disconnect', provider });
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      className="bg-card space-y-3 rounded-xl border p-4"
    >
      <div>
        <h2 id={titleId} className="font-semibold">
          {m['admin.traffic.connections.title']()}
        </h2>
        <p className={descriptionClass}>
          {m['admin.traffic.connections.readOnly']()}
        </p>
      </div>
      {callback === 'success' && (
        <p role="status" className={descriptionClass}>
          {m['admin.traffic.connections.callbackSuccess']()}
        </p>
      )}
      {callback === 'error' && (
        <p role="alert" className="text-destructive text-sm">
          {reason === 'restart'
            ? m['admin.traffic.connections.restart']()
            : reason === 'property'
              ? m['admin.traffic.connections.propertyError']()
              : m['admin.traffic.connections.callbackError']()}
        </p>
      )}
      {credentialsSaved && (
        <p role="status" className={descriptionClass}>
          {m['admin.traffic.connections.form.saved']()}
        </p>
      )}
      {query.isPending && (
        <p className={descriptionClass}>
          {m['admin.traffic.connections.loading']()}
        </p>
      )}
      {query.isError && (
        <div className="space-y-2">
          <p role="alert" className="text-destructive text-sm">
            {m['admin.traffic.connections.loadError']()}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {m['admin.traffic.connections.retry']()}
          </Button>
        </div>
      )}
      {mutation.isError && (
        <p role="alert" className="text-destructive text-sm">
          {mutation.variables.action === 'connect'
            ? m['admin.traffic.connections.connectError']()
            : m['admin.traffic.connections.disconnectError']()}
        </p>
      )}
      {disconnectResult?.revocationUnconfirmed && (
        <p role="alert" className="text-destructive text-sm">
          {m['admin.traffic.connections.revocationUnconfirmed']()}
        </p>
      )}
      {disconnectResult && !disconnected && (
        <p role="alert" className="text-destructive text-sm">
          {m['admin.traffic.connections.disconnectStatusUnconfirmed']()}
        </p>
      )}
      {disconnected && !disconnectResult.revocationUnconfirmed && (
        <p role="status" className={descriptionClass}>
          {m['admin.traffic.connections.disconnectSuccess']()}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {query.isSuccess &&
          providers.map((provider) => {
            const state = query.data[provider];
            const isGsc = provider === 'gsc';
            const connected = isConnected(state);
            const unconfigured = state === 'missing';
            const canEdit =
              state === 'ready' &&
              query.data.canEditConfiguration?.[provider] === true;
            const showSetupGuide = unconfigured || state === 'invalid';
            const connectLabel = isGsc
              ? m['admin.traffic.connections.connectGsc']()
              : m['admin.traffic.connections.connectGa4']();
            const disconnectLabel = isGsc
              ? m['admin.traffic.connections.disconnectGsc']()
              : m['admin.traffic.connections.disconnectGa4']();
            return (
              <article key={provider} className={sourceClass}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="text-sm font-medium">
                    {isGsc
                      ? m['admin.traffic.connections.gsc']()
                      : m['admin.traffic.connections.ga4']()}
                  </h3>
                  {connected && (
                    <span className={connectedClass}>
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-current"
                      />
                      {stateLabels.connected()}
                    </span>
                  )}
                </div>
                {state !== 'connected' && (
                  <p className={descriptionClass}>{stateLabels[state]()}</p>
                )}
                {canConfigure && (unconfigured || canEdit) && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      aria-expanded={activeConfiguration?.provider === provider}
                      disabled={busy}
                      onClick={() => {
                        setCredentialsSaved(false);
                        setConfiguration({
                          provider,
                          origin: window.location.origin,
                          editing: canEdit,
                        });
                      }}
                    >
                      {canEdit
                        ? m['admin.traffic.connections.form.edit']()
                        : m['admin.traffic.connections.form.open']()}
                    </Button>
                    {unconfigured && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled
                      >
                        {connectLabel}
                      </Button>
                    )}
                  </div>
                )}
                {activeConfiguration?.provider === provider && (
                  <TrafficGoogleForm
                    provider={provider}
                    origin={activeConfiguration.origin}
                    editing={activeConfiguration.editing}
                    onCancel={() => setConfiguration(null)}
                    onSaved={readConfigurationStatus}
                  />
                )}
                {unconfigured &&
                  !canConfigure &&
                  query.data.canConfigure !== undefined && (
                    <p className={descriptionClass}>
                      {m['admin.traffic.connections.form.permission']()}
                    </p>
                  )}
                {showSetupGuide && (
                  <a
                    className={buttonVariants({
                      size: 'sm',
                      variant: 'outline',
                    })}
                    href={
                      isGsc
                        ? 'https://console.cloud.google.com/apis/library/searchconsole.googleapis.com'
                        : 'https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com'
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {isGsc
                      ? m['admin.traffic.connections.openGsc']()
                      : m['admin.traffic.connections.openGa4']()}{' '}
                    ↗
                  </a>
                )}
                {showSetupGuide && (
                  <details className="space-y-2 text-sm wrap-anywhere">
                    <summary className="text-primary cursor-pointer font-medium">
                      {m['admin.traffic.connections.setup']()}
                    </summary>
                    <a
                      className="underline"
                      href="https://console.cloud.google.com/apis/credentials"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Google Cloud · OAuth 2.0 ↗
                    </a>
                    <p>
                      {isGsc
                        ? m['admin.traffic.connections.configureGsc']()
                        : m['admin.traffic.connections.configureGa4']()}
                    </p>
                    <code className="block text-xs">
                      {isGsc
                        ? 'TRAFFIC_GSC_PROPERTY · TRAFFIC_GSC_CLIENT_ID · TRAFFIC_GSC_CLIENT_SECRET'
                        : 'GA4_PROPERTY_ID · GA4_CLIENT_ID · GA4_CLIENT_SECRET'}{' '}
                      · CONFIG_ENCRYPTION_KEY
                    </code>
                    <p>{m['admin.traffic.connections.afterSetup']()}</p>
                  </details>
                )}
                {!query.data.canManage &&
                  (state === 'ready' || state === 'reauthorize') && (
                    <p className={descriptionClass}>
                      {m['admin.traffic.connections.needManager']()}
                    </p>
                  )}
                {state === 'invalid' && (
                  <p className={descriptionClass}>
                    {m['admin.traffic.connections.checkConfiguration']()}
                  </p>
                )}
                {query.data.canManage === true &&
                  (state === 'ready' || state === 'reauthorize') && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        mutation.mutate({ action: 'connect', provider })
                      }
                    >
                      {state === 'reauthorize'
                        ? isGsc
                          ? m['admin.traffic.connections.reauthorizeGsc']()
                          : m['admin.traffic.connections.reauthorizeGa4']()
                        : connectLabel}
                    </Button>
                  )}
                {query.data.canManage === true && state === 'connected' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void disconnect(provider, disconnectLabel)}
                  >
                    {disconnectLabel}
                  </Button>
                )}
                {connected &&
                  (query.data.canSync === true ||
                    query.data.sync?.[provider]) && (
                    <TrafficSync
                      status={query.data.sync?.[provider]}
                      canSync={query.data.canSync === true}
                      disabled={busy}
                      pending={
                        syncMutation.isPending &&
                        syncMutation.variables.provider === provider &&
                        syncMutation.variables.action !== 'schedule'
                      }
                      error={
                        syncMutation.isError &&
                        syncMutation.variables.provider === provider
                          ? m['admin.traffic.connections.sync.requestError']()
                          : undefined
                      }
                      onSync={() => requestSync({ action: 'sync', provider })}
                      onSchedule={(hours) =>
                        requestSync({ action: 'schedule', provider, hours })
                      }
                      onBackfill={() => void backfill(provider)}
                    />
                  )}
              </article>
            );
          })}
      </div>
      {dialog}
    </section>
  );
}
