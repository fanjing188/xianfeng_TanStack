import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useLocation } from '@tanstack/react-router';
import { toast } from 'sonner';

import { useSession } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { Link } from '@/core/i18n/navigation';
import { apiGet, apiPost } from '@/lib/api-client';
import {
  blocked,
  optionalSteps,
  stages,
  type Overview,
  type Progress,
  type Receipts,
} from '@/lib/site-ops';
import { Button } from '@/components/ui/button';

import { launchSettings } from './-launch-settings';

export const Route = createFileRoute('/admin/ops')({ component: Ops });
const t = (key: string) => tDynamic('admin.ops.' + key);
const focus = (id: string) => {
  const el = document.getElementById('step-' + id);
  el?.focus();
  el?.scrollIntoView({ block: 'center' });
};
function ReceiptList({ receipts }: { receipts: Receipts }) {
  return (
    <div className="space-y-1">
      {Object.entries(receipts).map(([name, r]) => (
        <div key={name} className="text-sm">
          {t(name)} ·{' '}
          {t(
            r.state === 'retry'
              ? 'retrying'
              : r.state === 'blocked'
                ? 'rejected'
                : r.state
          )}{' '}
          {r.status} {r.pages !== undefined && ' · ' + r.pages}{' '}
          {r.next && (
            <span>
              {t('next')} {new Date(r.next).toLocaleString()}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
function Ops() {
  const { opsAccess, sections } = Route.useRouteContext();
  const { data: session } = useSession();
  const hash = useLocation().hash;
  const can = (action: string) => opsAccess.includes('admin.ops.' + action);
  const scope = ['ops', session?.user.id, opsAccess.join(',')];
  const cache = useQueryClient();
  const options = { gcTime: 0, retry: false, staleTime: 0 };
  const steps = useQuery({
    ...options,
    queryKey: [...scope, 'steps'],
    enabled: !!session && can('onboarding.read'),
    queryFn: () =>
      apiGet<Progress & { revision: number }>('/api/admin/ops/onboarding'),
  });
  const info = useQuery({
    ...options,
    queryKey: [...scope, 'status'],
    enabled: !!session && can('read'),
    queryFn: () =>
      apiGet<Overview & { revision: number; busy: boolean }>(
        '/api/admin/ops/read'
      ),
  });
  const mutation = useMutation({
    mutationFn: ({ path, data }: { path: string; data: unknown }) =>
      apiPost('/api/admin/ops/' + path, data),
    onSuccess: () => {
      toast.success(t('saved'));
    },
    onError: () => {
      toast.error(t('error'));
    },
    onSettled: () => cache.invalidateQueries({ queryKey: scope }),
  });
  const progress = steps.isError ? undefined : steps.data;
  const status = info.isError ? undefined : info.data;
  useEffect(() => {
    if (progress && hash.startsWith('step-')) focus(hash.slice(5));
  }, [hash, !!progress]);
  const readOnly = !can('onboarding.write');
  const busy = mutation.isPending;
  return (
    <main className="mx-auto w-full max-w-5xl min-w-0 space-y-6 p-3 sm:p-6">
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      {(steps.isError || info.isError || status?.busy) && (
        <Button
          onClick={() => void cache.invalidateQueries({ queryKey: scope })}
        >
          {status?.busy ? t('busy') : t('reload')}
        </Button>
      )}
      {(steps.isLoading || info.isLoading) && <p>{t('loading')}</p>}
      {progress && (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">
            {t('checklist')} · {Object.keys(progress.steps).length}/
            {stages.flat().length} {readOnly && t('readonly')}
          </h2>
          {stages.map((stage, i) => (
            <div key={i} className="bg-card rounded-xl border p-4">
              <h3 className="mb-2 font-semibold">
                {i + 1} · {t('stage' + i)}
              </h3>
              <div className="divide-y">
                {stage.map((step) => {
                  const prerequisite = blocked(progress, step);
                  const value = progress.steps[step];
                  return (
                    <div
                      key={step}
                      id={'step-' + step}
                      tabIndex={-1}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 focus:ring-2"
                    >
                      <div className="space-y-1">
                        <p>{t(step)}</p>
                        {prerequisite && (
                          <button
                            type="button"
                            className="text-muted-foreground text-left text-sm underline"
                            onClick={() => focus(prerequisite)}
                          >
                            {t('blocked')} · {t(prerequisite)}
                          </button>
                        )}
                        {value && (
                          <p className="text-muted-foreground text-sm">
                            {t(value === 'done' ? 'completed' : 'skipped')}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {launchSettings[step] &&
                          sections.includes('/settings') && (
                            <Link
                              className="text-sm underline"
                              href={'/admin/settings?launch=' + step}
                            >
                              {t('settings')}
                            </Link>
                          )}
                        {!readOnly &&
                          (value
                            ? ['restore']
                            : prerequisite
                              ? []
                              : optionalSteps.includes(step)
                                ? ['done', 'skip']
                                : ['done']
                          ).map((action) => (
                            <Button
                              key={action}
                              data-op={action}
                              size="sm"
                              variant={
                                action === 'done' ? 'default' : 'outline'
                              }
                              disabled={busy}
                              onClick={() =>
                                mutation.mutate({
                                  path: 'onboarding',
                                  data: {
                                    step,
                                    action,
                                    revision: progress.revision,
                                  },
                                })
                              }
                            >
                              {t(action)}
                            </Button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          <details>
            <summary>
              {t('history')} · {progress.history.length}
            </summary>
            {progress.history.map((h) => (
              <p key={h.revision} className="py-1 text-sm">
                {new Date(h.at).toLocaleString()} · {t(h.step)} · {t(h.action)}
              </p>
            ))}
          </details>
        </section>
      )}
      {status && (
        <section
          className="bg-card space-y-4 rounded-xl border p-4"
          id="inspection"
        >
          <h2 className="text-xl font-semibold">{t('inspect')}</h2>
          <p className="text-muted-foreground text-sm">{t('hint')}</p>
          {status.paused && <strong>{t('paused')}</strong>}
          <div className="flex flex-wrap gap-2">
            {['verify', 'run', 'configure', 'submit', 'cancel', 'retry']
              .filter(can)
              .map((path) => (
                <Button
                  key={path}
                  variant="outline"
                  disabled={busy || status.busy}
                  onClick={() =>
                    mutation.mutate({
                      path,
                      data: {
                        revision: status.revision,
                        ...(path === 'configure'
                          ? { automatic: !status.automatic }
                          : {}),
                      },
                    })
                  }
                >
                  {t(
                    path === 'configure'
                      ? status.automatic
                        ? 'disable'
                        : 'enable'
                      : path
                  )}
                </Button>
              ))}
          </div>
          {status.health && (
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(status.health).map(([key, value]) => (
                <div key={key} className="rounded-lg border p-3 text-sm">
                  {t(key)} ·{' '}
                  {t(value === null ? 'na' : value ? 'ready' : 'missing')}
                </div>
              ))}
            </div>
          )}
          {status.count !== undefined && (
            <p>
              {t('count')} · {status.count}
            </p>
          )}
          <ReceiptList receipts={status.receipts} />
          <details>
            <summary>
              {t('history')} · {status.history.length}
            </summary>
            {status.history.map((h, i) => (
              <div key={i} className="border-b py-2 text-sm">
                {new Date(h.at).toLocaleString()} · {t(h.action)}
                <ReceiptList receipts={h.receipts} />
              </div>
            ))}
          </details>
        </section>
      )}
    </main>
  );
}
