import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';

import { useCurrentLocale } from '@/core/i18n/navigation';
import type { RiskReport } from '@/lib/activity-admin';
import {
  activityPolicyCommand,
  activityPolicyPresets,
  type ActivityPolicyCommand,
} from '@/lib/activity-operations-v2';
import { apiGet, apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  activityUtc,
  localizedActivityName,
  useActivityConfirmation,
} from './-activity-ui';
import {
  activityError,
  activityPanel,
  activitySelect,
  PolicyFields,
  policySummary,
  v2,
} from './-activity-v2';

export function ActivityPolicies({
  report,
  canWrite,
  refresh,
  open,
  canOpen,
}: {
  report: RiskReport;
  canWrite: boolean;
  refresh: () => Promise<unknown>;
  open: (ref: string) => void;
  canOpen: (ref: string) => boolean;
}) {
  const [edit, setEdit] =
    useState<Extract<ActivityPolicyCommand, { action: 'save' }>>();
  const [filters, setFilters] = useState({
    activity: '',
    from: '',
    until: '',
    signal: '',
    outcome: '',
  });
  const locale = useCurrentLocale();
  const label = (item: RiskReport['applicable'][number]) =>
    localizedActivityName(locale, item.en, item.zh) || item.ref;
  const registry = report.registry;
  const revision = report.registryRevision ?? 0;
  const confirmation = useActivityConfirmation();
  const mutation = useMutation({
    mutationFn: (command: ActivityPolicyCommand) =>
      apiPost('/api/admin/activity-risk/policies', command),
    onSuccess: async () => {
      setEdit(undefined);
      await refresh();
      toast.success(v2('saved'));
    },
    onError: (error) => toast.error(activityError(error)),
  });
  const related = (id: string) =>
    report.applicable.filter(({ ref }) => {
      const binding = registry?.bindings[ref];
      return binding?.mode === 'shared' && binding.id === id;
    });
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['admin-activity-risk-events', filters, page],
    queryFn: () => {
      const query = new URLSearchParams({ page: String(page) });
      if (filters.activity) query.set('ref', filters.activity);
      if (filters.from) query.set('from', new Date(filters.from).toISOString());
      if (filters.until)
        query.set(
          'until',
          new Date(Date.parse(filters.until) + 86_400_000).toISOString()
        );
      if (filters.signal) query.set('signal', filters.signal);
      if (filters.outcome) query.set('outcome', filters.outcome);
      return apiGet<RiskReport['events']>(
        '/api/admin/activity-risk/events?' + query
      );
    },
    retry: false,
    refetchInterval: 15_000,
  });
  const events = query.isSuccess ? query.data : [];
  const filter = (change: Partial<typeof filters>) => {
    setPage(1);
    setFilters({ ...filters, ...change });
  };
  return (
    <>
      <section className={activityPanel}>
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{v2('risk')}</h2>
          {canWrite && (
            <Button
              variant="outline"
              onClick={() =>
                setEdit({
                  action: 'save',
                  id: crypto.randomUUID(),
                  revision,
                  policy: { name: '', rule: activityPolicyPresets.standard },
                })
              }
            >
              {v2('newPolicy')}
            </Button>
          )}
        </header>
        <div className="divide-y">
          {Object.entries(activityPolicyPresets).map(([preset, rule]) => (
            <div
              key={preset}
              className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
            >
              <div>
                <strong>{v2(preset)}</strong>
                <p className="text-muted-foreground">{policySummary(rule)}</p>
              </div>
              {canWrite && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setEdit({
                      action: 'save',
                      id: crypto.randomUUID(),
                      revision,
                      policy: { name: '', rule },
                    })
                  }
                >
                  {v2('copy')}
                </Button>
              )}
            </div>
          ))}
          {Object.entries(registry?.policies ?? {}).map(([id, item]) => (
            <div
              key={id}
              data-activity-policy={id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3 text-sm"
            >
              <div className="min-w-0 break-words">
                <strong>{item.name}</strong>
                <p className="text-muted-foreground">
                  {policySummary(item.rule)}
                </p>
                <div>
                  {related(id).map((item) =>
                    canOpen(item.ref) ? (
                      <Button
                        key={item.ref}
                        variant="link"
                        className="h-auto max-w-full wrap-anywhere whitespace-normal"
                        onClick={() => open(item.ref)}
                      >
                        {label(item)}
                      </Button>
                    ) : (
                      <span className="block wrap-anywhere" key={item.ref}>
                        {label(item)}
                      </span>
                    )
                  )}
                </div>
              </div>
              {canWrite && (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setEdit({ action: 'save', id, revision, policy: item })
                    }
                  >
                    {v2('edit')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={related(id).length > 0}
                    onClick={() =>
                      confirmation.confirm({
                        title: v2('deletePolicy'),
                        name: item.name,
                        run: () =>
                          mutation.mutateAsync({
                            action: 'delete',
                            id,
                            revision,
                          }),
                        message: activityError,
                      })
                    }
                  >
                    {v2('delete')}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
        {edit && (
          <div className="space-y-3 rounded-lg border p-3">
            <label className="block text-sm">
              {v2('policyName')}
              <Input
                value={edit.policy.name}
                onChange={(e) =>
                  setEdit({
                    ...edit,
                    policy: { ...edit.policy, name: e.target.value },
                  })
                }
              />
            </label>
            <PolicyFields
              rule={edit.policy.rule}
              change={(rule) =>
                setEdit({ ...edit, policy: { ...edit.policy, rule } })
              }
            />
            {edit.policy.name.trim().length > 80 && (
              <p role="alert" className="text-destructive text-sm">
                {v2('invalidPolicyName')}
              </p>
            )}
            <p className="text-sm">
              {v2('affected')} · {related(edit.id).map(label).join(', ') || '0'}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={
                  !activityPolicyCommand.safeParse(edit).success ||
                  mutation.isPending
                }
                onClick={() =>
                  confirmation.confirm({
                    title: v2('confirmPolicy'),
                    name: edit.policy.name,
                    summary: [
                      policySummary(edit.policy.rule),
                      ...related(edit.id).map(label),
                    ],
                    run: () => mutation.mutateAsync(edit),
                    message: activityError,
                  })
                }
              >
                {v2('reviewPolicy')}
              </Button>
              <Button variant="ghost" onClick={() => setEdit(undefined)}>
                {v2('cancel')}
              </Button>
            </div>
          </div>
        )}
      </section>
      <section className={activityPanel}>
        <h3 className="text-lg font-semibold">{v2('events')}</h3>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <label className="min-w-0 text-sm">
            {v2('activity')}
            <select
              className={activitySelect}
              value={filters.activity}
              onChange={(e) => filter({ activity: e.target.value })}
            >
              <option value="">{v2('all')}</option>
              {report.applicable.map(({ ref, en, zh }) => (
                <option key={ref} value={ref}>
                  {localizedActivityName(locale, en, zh) || ref}
                </option>
              ))}
            </select>
          </label>
          {(['from', 'until'] as const).map((field) => (
            <label className="min-w-0 text-sm" key={field}>
              {v2(field)}
              <Input
                type="date"
                value={filters[field]}
                onChange={(e) => filter({ [field]: e.target.value })}
              />
            </label>
          ))}
          {Object.entries({
            signal: ['device', 'ip', 'both', 'identity'],
            outcome: [
              'blocked',
              'required',
              'rejected',
              'unavailable',
              'verified',
            ],
          }).map(([field, values]) => (
            <label className="min-w-0 text-sm" key={field}>
              {v2(field)}
              <select
                className={activitySelect}
                value={filters[field as 'signal' | 'outcome']}
                onChange={(e) => filter({ [field]: e.target.value })}
              >
                <option value="">{v2('all')}</option>
                {values.map((value) => (
                  <option key={value} value={value}>
                    {v2('event_' + value)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {events.length ? (
          <ul className="divide-y text-sm">
            {events.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap gap-x-3 gap-y-1 py-2 break-all"
              >
                <span>
                  {report.applicable
                    .filter(({ ref }) => ref === event.ref)
                    .map(label)[0] ?? event.ref}
                </span>
                <time dateTime={event.created}>
                  {activityUtc(event.created)}
                </time>
                <span>
                  {v2('event_' + event.signal)} · {v2('event_' + event.outcome)}
                </span>
                {event.subject && <span>{event.subject}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            {v2(
              query.isError
                ? 'unknown'
                : query.isPending
                  ? 'checking'
                  : 'noEvents'
            )}
          </p>
        )}
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            {v2('previous')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={events.length < 50}
            onClick={() => setPage(page + 1)}
          >
            {v2('next')}
          </Button>
        </div>
      </section>
      {confirmation.dialog}
    </>
  );
}
