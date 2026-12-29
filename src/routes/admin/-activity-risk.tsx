import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { tDynamic } from '@/core/i18n/dynamic';
import { useCurrentLocale } from '@/core/i18n/navigation';
import {
  riskDecision,
  riskWrite,
  type RiskActivity,
  type RiskReport,
} from '@/lib/activity-admin';
import { adminErrorMessage } from '@/lib/admin-error-message';
import { apiGet, apiPut } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import {
  activityTypeId,
  at,
  typeName,
  type ActivityType,
} from './-activity-types';
import {
  activityDrawer,
  activityErrorCode,
  localizedActivityName,
  StatusBadge,
  useActivityConfirmation,
} from './-activity-ui';

export const v5 = (key: string) => tDynamic('ops.v5.' + key);
const url = '/api/admin/activity-risk';
const riskKey = ['admin-activity-risk'] as const;
const selectStyle =
  'bg-background min-h-9 min-w-0 rounded-md border px-2 text-sm';
const card = 'bg-card min-w-0 overflow-hidden rounded-xl border';
export const beijingTime = (iso: string, lang = 'en') =>
  new Intl.DateTimeFormat(lang, {
    timeZone: 'Asia/Shanghai',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso));

export function useActivityRisk(enabled: boolean) {
  return useQuery({
    queryKey: riskKey,
    retry: false,
    queryFn: () => apiGet<RiskReport>(url),
    enabled,
    refetchInterval: 15_000,
  });
}
export type RiskQuery = ReturnType<typeof useActivityRisk>;
type RiskReady = RiskReport['ready'] & {
  siteKey?: boolean;
  turnstileSecret?: boolean;
};
type RiskPolicy = RiskReport['policy'];

function missingReadiness(data: RiskReport) {
  const ready: RiskReady = data.ready;
  const missing = ready.network ? [] : ['missingNetwork'];
  if (data.policy.action === 'verify') {
    if (ready.siteKey === false) missing.push('missingSiteKey');
    if (ready.turnstileSecret === false) missing.push('missingSecret');
    if (
      !ready.verification &&
      ready.siteKey !== false &&
      ready.turnstileSecret !== false
    )
      missing.push('missingVerification');
  }
  return missing;
}

export function riskState(data: RiskReport, item: RiskActivity) {
  if (!data.policy.refs.includes(item.ref)) return 'unlinked';
  if (!data.policy.enabled) return 'disabled';
  if (item.status !== 'active') return 'waiting';
  if (missingReadiness(data).length) return 'unavailable';
  return 'detecting';
}

export function RiskStatus({
  data,
  item,
}: {
  data: RiskReport;
  item: RiskActivity;
}) {
  const state = riskState(data, item);
  return (
    <StatusBadge
      state={state}
      label={v5(state === 'disabled' ? 'linkedDisabled' : state)}
    />
  );
}

function riskError(error: unknown) {
  switch (activityErrorCode(error)) {
    case 'activity_risk_conflict':
      return v5('conflict');
    case 'activity_risk_scope':
      return v5('scopeError');
    default:
      return v5('saveError');
  }
}

export function useRiskWrite(report: RiskQuery) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (draft: RiskPolicy) =>
      apiPut<{ revision: number }>(url, riskWrite.parse(draft)),
    onSuccess: async (result, draft) => {
      await client.cancelQueries({ queryKey: riskKey });
      if (typeof result?.revision === 'number') {
        client.setQueryData<RiskReport>(riskKey, (live) =>
          live && live.policy.revision < result.revision
            ? { ...live, policy: { ...draft, revision: result.revision } }
            : live
        );
      }
      await report.refetch();
    },
  });
}

export function RiskLinkButton({
  item,
  data,
  save,
}: {
  item: RiskActivity;
  data: RiskReport;
  save: ReturnType<typeof useRiskWrite>;
}) {
  const linked = data.policy.refs.includes(item.ref);
  return (
    <Button
      size="sm"
      variant="outline"
      aria-pressed={linked}
      disabled={save.isPending}
      onClick={() =>
        save.mutate({
          ...data.policy,
          refs: linked
            ? data.policy.refs.filter((ref) => ref !== item.ref)
            : [...data.policy.refs, item.ref],
        })
      }
    >
      {v5(linked ? 'unlink' : 'link')}
    </Button>
  );
}

export function RiskSaveError({
  error,
  refresh,
}: {
  error: unknown;
  refresh: () => Promise<boolean>;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  if (!error) return null;
  const code = activityErrorCode(error);
  const refs = error instanceof Error && 'issues' in error;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p role="alert" className="text-destructive">
        {refs ? v5('invalidScope') : riskError(error)}
      </p>
      {['activity_risk_conflict', 'activity_risk_scope'].includes(code) && (
        <Button
          size="sm"
          type="button"
          variant="outline"
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true);
            setRefreshFailed(!(await refresh()));
            setRefreshing(false);
          }}
        >
          {v5('refreshPolicy')}
        </Button>
      )}
      {refreshFailed && (
        <p role="alert" className="text-destructive">
          {v5('loadFailed')}
        </p>
      )}
    </div>
  );
}

export function ActivityRisk({
  report,
  canWrite,
  onActivity,
  focus,
  configureGuest,
  linkSave,
  activityTypes,
}: {
  report: RiskQuery;
  activityTypes: ReadonlyMap<string, ActivityType>;
  canWrite: boolean;
  onActivity: (ref: string) => boolean;
  focus?: string;
  configureGuest?: () => void;
  linkSave: ReturnType<typeof useRiskWrite>;
}) {
  const locale = useCurrentLocale();
  const [modal, setModal] = useState('');
  const [typeFilter, setTypeFilter] = useState<{
    value: string;
    focus?: string;
  }>();
  const confirmation = useActivityConfirmation();
  const typeOf = (item: RiskActivity) => {
    const id = activityTypeId(item, item.kind);
    return activityTypes.has(id) ? id : activityTypeId({}, item.kind);
  };
  const data = report.isSuccess ? report.data : undefined;
  const focusedActivity = !!data?.applicable.some(
    (item) => item.ref === focus && !item.archived
  );
  useEffect(() => {
    if (focus && focusedActivity)
      document.getElementById('risk-row-' + focus)?.focus();
  }, [focus, focusedActivity]);
  if (!data)
    return report.isError ? (
      <section className={card + ' p-4'} aria-label={v5('guard')}>
        <h2 className="font-semibold">{v5('guard')}</h2>
        <p role="alert" className="text-destructive text-sm">
          {adminErrorMessage(report.error, m['ops.v5.loadFailed']())}
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void report.refetch()}
        >
          {v5('refreshPolicy')}
        </Button>
      </section>
    ) : (
      <p role="status">{v5('loadingPolicy')}</p>
    );
  const { policy, applicable } = data;
  const name = (ref: string) => {
    const row = applicable.find((item) => item.ref === ref);
    return (
      localizedActivityName(locale, row?.en, row?.zh) ||
      m['ops.unknownCampaign']()
    );
  };
  const detecting = applicable.filter(
    (item) => riskState(data, item) === 'detecting'
  );
  const active = applicable.filter((item) => !item.archived);
  const typeLabel = (item: RiskActivity) => {
    const type = activityTypes.get(typeOf(item));
    return type ? typeName(type, locale) : v5(item.kind);
  };
  const typeChoices = new Map(
    active.map((item) => [typeOf(item), typeLabel(item)] as const)
  );
  const selectedType =
    typeFilter?.focus === focus && typeChoices.has(typeFilter?.value ?? '')
      ? (typeFilter?.value ?? '')
      : '';
  const scope = selectedType
    ? active.filter((item) => typeOf(item) === selectedType)
    : active;
  const scopeLinked = scope.filter((item) =>
    policy.refs.includes(item.ref)
  ).length;
  const bulk = (link: boolean) => {
    if (!selectedType || !canWrite || linkSave.isPending) return;
    const changed = scope.filter(
      (item) => policy.refs.includes(item.ref) !== link
    );
    if (!changed.length) return;
    const refs = new Set(changed.map((item) => item.ref));
    confirmation.confirm({
      title: at(link ? 'bulkLink' : 'bulkUnlink'),
      name: typeChoices.get(selectedType),
      summary: [
        m['ops.types.bulkHint']({ count: refs.size }),
        ...changed.map((item) => name(item.ref)),
      ],
      run: async () => {
        const latest = await report.refetch();
        if (!latest.isSuccess) throw latest.error;
        const { applicable, policy } = latest.data;
        const latestRefs = applicable
          .filter(
            (item) =>
              !item.archived &&
              typeOf(item) === selectedType &&
              policy.refs.includes(item.ref) !== link
          )
          .map((item) => item.ref);
        if (
          latestRefs.length !== refs.size ||
          latestRefs.some((ref) => !refs.has(ref))
        )
          throw new Error('activity_type_scope_changed');
        await linkSave.mutateAsync({
          ...policy,
          refs: link
            ? [...policy.refs, ...latestRefs]
            : policy.refs.filter((ref) => !refs.has(ref)),
        });
      },
      message: (error) =>
        error instanceof Error &&
        error.message === 'activity_type_scope_changed'
          ? at('bulkChanged')
          : error instanceof z.ZodError
            ? v5('invalidScope')
            : riskError(error),
    });
  };
  const missing = missingReadiness(data);
  const event = data.events.find((item) => item.id === modal);
  const detail = applicable.find((item) => item.ref === modal);
  return (
    <div className="space-y-4">
      <section className={card}>
        <header className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h2 className="font-semibold">
              {v5('guard')}{' '}
              <StatusBadge
                state={policy.enabled ? 'active' : 'paused'}
                label={v5(policy.enabled ? 'enabled' : 'disabled')}
              />
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!active.length}
              onClick={() => setModal('simulation')}
            >
              {v5('simulate')}
            </Button>
            {canWrite && (
              <Button size="sm" onClick={() => setModal('config')}>
                {v5('configure')}
              </Button>
            )}
          </div>
        </header>
        <dl className="bg-muted/40 grid grid-cols-2 divide-x divide-y border-t sm:grid-cols-4 sm:divide-y-0">
          {[
            [v5('device'), policy.device],
            [v5('ip'), policy.ip],
            [v5('action'), v5(policy.action)],
            [
              v5('detectingLinked'),
              `${detecting.length} / ${policy.refs.length}`,
            ],
          ].map(([label, value]) => (
            <div className="min-w-0 p-3" key={label}>
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        {missing.length > 0 && (
          <div
            role="status"
            className="space-y-2 border-t p-3 text-sm text-amber-800 dark:text-amber-300"
          >
            <ul className="list-disc space-y-1 pl-5">
              {missing.map((key) => (
                <li key={key}>{v5(key)}</li>
              ))}
            </ul>
            {missing.includes('missingSiteKey') && configureGuest && (
              <Button variant="outline" size="sm" onClick={configureGuest}>
                {v5('guestConfiguration')}
              </Button>
            )}
          </div>
        )}
      </section>
      <section className={card}>
        <header className="flex flex-wrap items-center justify-between gap-2 p-4">
          <h2 className="font-semibold">{v5('scope')}</h2>
          {canWrite && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setModal('scope')}
            >
              {v5('manage')}
            </Button>
          )}
        </header>
        <div className="flex min-w-0 flex-wrap items-end gap-2 border-t p-4">
          <label className="grid max-w-full min-w-0 gap-1 text-sm">
            {at('tab')}
            <select
              className={selectStyle + ' max-w-full'}
              value={selectedType}
              onChange={(event) =>
                setTypeFilter({ value: event.target.value, focus })
              }
            >
              <option value="">{at('riskAllTypes')}</option>
              {Array.from(typeChoices, ([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {canWrite && selectedType && (
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-auto min-h-8 whitespace-normal"
                disabled={linkSave.isPending || scopeLinked === scope.length}
                onClick={() => bulk(true)}
              >
                {at('bulkLink')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-auto min-h-8 whitespace-normal"
                disabled={linkSave.isPending || !scopeLinked}
                onClick={() => bulk(false)}
              >
                {at('bulkUnlink')}
              </Button>
            </div>
          )}
        </div>
        <div className="divide-y border-t">
          {!scope.length && (
            <p className="text-muted-foreground p-4 text-sm">{v5('empty')}</p>
          )}
          {scope.map((item) => {
            return (
              <div
                key={item.ref}
                tabIndex={focus === item.ref ? -1 : undefined}
                id={'risk-row-' + item.ref}
                className="focus-visible:bg-muted/70 grid min-w-0 gap-2 px-4 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center"
              >
                <strong className="min-w-0 break-words">
                  {name(item.ref)}
                  <small className="text-muted-foreground block font-normal">
                    {typeLabel(item)} ·{' '}
                    {v5(item.kind === 'guest' ? 'beforeSubmit' : 'beforeClaim')}
                  </small>
                </strong>
                <RiskStatus data={data} item={item} />
                <div className="flex flex-wrap gap-2">
                  {canWrite && (
                    <RiskLinkButton item={item} data={data} save={linkSave} />
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (!onActivity(item.ref)) setModal(item.ref);
                    }}
                  >
                    {v5('details')}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="px-4 has-[p]:border-t has-[p]:py-3">
          <RiskSaveError
            error={linkSave.error}
            refresh={async () => {
              const latest = await report.refetch();
              if (latest.isSuccess) linkSave.reset();
              return latest.isSuccess;
            }}
          />
        </div>
      </section>
      <section className={card}>
        <header className="p-4">
          <h2 className="font-semibold">{v5('events')}</h2>
        </header>
        <div className="divide-y border-t">
          {data.events.length === 0 && (
            <p className="text-muted-foreground p-4 text-sm">{v5('empty')}</p>
          )}
          {data.events.map((item) => (
            <button
              type="button"
              className="hover:bg-muted/45 grid min-h-12 w-full grid-cols-2 items-center gap-2 p-3 text-left text-sm sm:grid-cols-4"
              key={item.id}
              onClick={() => setModal(item.id)}
            >
              <strong className="min-w-0 break-words">{name(item.ref)}</strong>
              <span>
                {v5(item.signal)} · {v5(item.outcome)}
              </span>
              <span className="text-muted-foreground">
                {beijingTime(item.created, locale)}
              </span>
              <code className="text-xs">{item.subject ?? '—'}</code>
            </button>
          ))}
        </div>
      </section>
      {confirmation.dialog}
      <Dialog
        open={!!modal}
        onOpenChange={(open) => {
          if (!open) setModal('');
        }}
      >
        {modal && (
          <DialogContent
            className={activityDrawer}
            {...(modal === 'simulation'
              ? {}
              : { 'aria-describedby': undefined })}
          >
            <DialogTitle>
              {v5(
                modal === 'scope'
                  ? 'manage'
                  : modal === 'config'
                    ? 'configure'
                    : modal === 'simulation'
                      ? 'simulate'
                      : event
                        ? 'event'
                        : 'guard'
              )}
            </DialogTitle>
            {modal === 'simulation' && (
              <DialogDescription>{v5('simulationHint')}</DialogDescription>
            )}
            {(modal === 'config' || modal === 'scope') && canWrite && (
              <RiskEditor
                data={data}
                scopeOnly={modal === 'scope'}
                refresh={() => report.refetch()}
                close={() => setModal('')}
                name={name}
              />
            )}
            {modal === 'simulation' && (
              <RiskSimulation
                key={focus}
                active={active}
                focus={focus}
                policy={policy}
                name={name}
              />
            )}
            {detail && (
              <div className="space-y-2 text-sm">
                <h3 className="font-semibold">{name(detail.ref)}</h3>
                <p>
                  {typeLabel(detail)} · <RiskStatus data={data} item={detail} />
                </p>
              </div>
            )}
            {event && (
              <div className="space-y-2 text-sm">
                <strong>{name(event.ref)}</strong>
                <p>
                  {v5(event.signal)} · {v5(event.outcome)}
                </p>
                <p>
                  {beijingTime(event.created, locale)} · {event.subject ?? '—'}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (onActivity(event.ref)) setModal('');
                    else setModal(event.ref);
                  }}
                >
                  {v5('activity')}
                </Button>
              </div>
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

function RiskSimulation({
  active,
  focus,
  policy,
  name,
}: {
  active: RiskActivity[];
  focus?: string;
  policy: RiskPolicy;
  name: (ref: string) => string;
}) {
  const [target, setTarget] = useState(focus);
  const [device, setDevice] = useState('0');
  const [ip, setIp] = useState('0');
  const selectedRef =
    active.find((item) => item.ref === target)?.ref ?? active[0]?.ref ?? '';
  const simulation = useMutation({
    mutationFn: (input: { ref: string; device: string; ip: string }) =>
      apiGet<ReturnType<typeof riskDecision>>(
        `${url}/simulate?${new URLSearchParams(input)}`
      ),
  });
  const isCurrentResult = simulation.variables?.ref === selectedRef;
  return (
    <form
      className="min-w-0"
      onSubmit={(e) => {
        e.preventDefault();
        if (selectedRef && !simulation.isPending) {
          simulation.mutate({ ref: selectedRef, device, ip });
        }
      }}
      onChange={() => simulation.reset()}
    >
      <fieldset className="min-w-0 space-y-3" disabled={simulation.isPending}>
        <label className="grid min-w-0 gap-1 text-sm">
          {v5('activity')}
          <select
            className={selectStyle}
            value={selectedRef}
            onChange={(e) => setTarget(e.target.value)}
          >
            {active.map((item) => (
              <option key={item.ref} value={item.ref}>
                {name(item.ref)}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid min-w-0 gap-1 text-sm">
            {v5('device')}
            <Input
              type="number"
              min="0"
              max="2147483647"
              required
              value={device}
              onChange={(e) => setDevice(e.target.value)}
            />
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            {v5('ip')}
            <Input
              type="number"
              min="0"
              max="2147483647"
              required
              value={ip}
              onChange={(e) => setIp(e.target.value)}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['normal', 0, 0],
              ['deviceSample', policy.device, 0],
              ['ipSample', 0, policy.ip],
            ] as const
          ).map(([label, d, n]) => (
            <Button
              size="sm"
              variant="outline"
              type="button"
              key={label}
              onClick={() => {
                setDevice(String(d));
                setIp(String(n));
                simulation.reset();
              }}
            >
              {v5(label)}
            </Button>
          ))}
        </div>
        <Button type="submit" disabled={!selectedRef}>
          {v5('run')}
        </Button>
        {isCurrentResult && simulation.isError && (
          <p role="alert">{v5('failed')}</p>
        )}
        {isCurrentResult && simulation.data && (
          <p role="status" className="bg-muted rounded-lg p-3 text-sm">
            <strong>{v5(simulation.data.result)}</strong>
            {simulation.data.signal && ' · ' + v5(simulation.data.signal)}
          </p>
        )}
      </fieldset>
    </form>
  );
}

function RiskEditor({
  data,
  scopeOnly,
  refresh,
  close,
  name,
}: {
  data: RiskReport;
  scopeOnly: boolean;
  refresh: RiskQuery['refetch'];
  close: () => void;
  name: (ref: string) => string;
}) {
  const [draft, setDraft] = useState(data.policy);
  const [refreshing, setRefreshing] = useState(false);
  const valid = riskWrite.safeParse(draft);
  const choices = data.applicable.filter(
    (item) => !item.archived || draft.refs.includes(item.ref)
  );
  const save = useMutation({
    mutationFn: (value: RiskPolicy) => apiPut(url, value),
    onSuccess: async () => {
      await refresh();
      close();
    },
  });
  const was = data.applicable.filter(
    (item) => riskState(data, item) === 'detecting'
  );
  const next = data.applicable.filter(
    (item) => riskState({ ...data, policy: draft }, item) === 'detecting'
  );
  const removed = was.filter((item) => !next.some((n) => n.ref === item.ref));
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!save.isPending && !refreshing && valid.success)
          save.mutate(valid.data);
      }}
    >
      {scopeOnly && !data.policy.enabled && (
        <div className="space-y-2 rounded-lg border border-amber-500/50 p-3 text-sm">
          <p>{v5('disabledScopeHint')}</p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="size-4"
              disabled={save.isPending || refreshing}
              checked={draft.enabled}
              onChange={(e) =>
                setDraft({ ...draft, enabled: e.target.checked })
              }
            />
            {v5('enableOnSave')}
          </label>
        </div>
      )}
      {!scopeOnly && (
        <fieldset
          disabled={save.isPending || refreshing}
          className="space-y-3 text-sm"
        >
          <label className="flex items-center gap-2">
            <input
              className="size-4 accent-emerald-700"
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) =>
                setDraft({ ...draft, enabled: e.target.checked })
              }
            />
            {v5('enable')}
          </label>
          <div className="grid grid-cols-2 gap-2">
            {(['device', 'ip'] as const).map((key) => (
              <label className="grid gap-1" key={key}>
                {v5(key)}
                <Input
                  required
                  type="number"
                  min="1"
                  max="100000"
                  value={draft[key] || ''}
                  onChange={(e) =>
                    setDraft({ ...draft, [key]: Number(e.target.value) })
                  }
                />
              </label>
            ))}
          </div>
          <label className="grid gap-1">
            {v5('action')}
            <select
              className={selectStyle}
              value={draft.action}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  action: e.target.value === 'block' ? 'block' : 'verify',
                })
              }
            >
              <option value="verify">{v5('verify')}</option>
              <option value="block">{v5('block')}</option>
            </select>
          </label>
        </fieldset>
      )}
      <fieldset
        disabled={save.isPending || refreshing}
        className="max-h-60 min-w-0 divide-y overflow-y-auto rounded-lg border px-3"
      >
        <legend className="px-1 text-sm font-medium">{v5('scope')}</legend>
        {!choices.some((item) => !item.archived) && (
          <p className="py-3 text-sm">{v5('emptyScope')}</p>
        )}
        {choices.map((item) => (
          <label
            className="flex min-h-11 items-center gap-3 py-2 text-sm"
            key={item.ref}
          >
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-emerald-700"
              checked={draft.refs.includes(item.ref)}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  refs: e.target.checked
                    ? [...draft.refs, item.ref]
                    : draft.refs.filter((id) => id !== item.ref),
                })
              }
            />
            <span className="min-w-0 break-words">{name(item.ref)}</span>
          </label>
        ))}
      </fieldset>
      <div className="bg-muted rounded-lg p-3 text-sm" aria-live="polite">
        <p>
          <strong>{v5('previewLinked')}</strong> · {draft.refs.length}
        </p>
        <p className="break-words">
          {draft.refs.map(name).join(' · ') || v5('noneLinked')}
        </p>
        <p className="mt-2">
          <strong>{v5('previewDetecting')}</strong> · {next.length}
        </p>
        <p className="break-words">
          {next.map(({ ref }) => name(ref)).join(' · ') ||
            v5(draft.enabled ? 'noneDetecting' : 'policyOff')}
        </p>
        {removed.length > 0 && (
          <p className="break-words">
            {v5('removed')} · {removed.map(({ ref }) => name(ref)).join(' · ')}
          </p>
        )}
      </div>
      {!valid.success && (
        <ul role="alert" className="text-destructive text-sm">
          {valid.error.issues.map((issue, i) => {
            const field = issue.path[0];
            return (
              <li key={i}>
                {field === 'device' || field === 'ip'
                  ? v5(field) + ' · ' + v5('invalidThreshold')
                  : v5('invalidScope')}
              </li>
            );
          })}
        </ul>
      )}
      <RiskSaveError
        error={save.error}
        refresh={async () => {
          if (refreshing) return false;
          setRefreshing(true);
          const latest = await refresh();
          if (latest.isSuccess) {
            setDraft(latest.data.policy);
            save.reset();
          }
          setRefreshing(false);
          return latest.isSuccess;
        }}
      />
      <Button
        type="submit"
        disabled={save.isPending || refreshing || !valid.success}
      >
        {v5('save')}
      </Button>
    </form>
  );
}
