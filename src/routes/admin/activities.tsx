import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, notFound } from '@tanstack/react-router';
import { z } from 'zod';

import { tDynamic } from '@/core/i18n/dynamic';
import { useCurrentLocale } from '@/core/i18n/navigation';
import {
  campaignStatus,
  rewardState,
  signupValues,
} from '@/lib/activity-admin';
import { apiGet } from '@/lib/api-client';
import { formatDateTime } from '@/lib/time';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { useGuestAdmin } from './-activity-guest';
import { useRewardAdmin } from './-activity-rewards';
import { fresh, GuestDetail } from './-guest-campaigns';
import { dollars, Quota } from './-guest-shared';
import { SignupBonus } from './-signup-bonus';

const search = z
  .object({
    tab: z.string().optional(),
    kind: z.string().optional(),
    section: z.string().optional(),
    campaign: z.union([z.uuid(), z.literal('paid')]).optional(),
    state: z.string().optional(),
    q: z.coerce.string().optional(),
  })
  .partial();
export const Route = createFileRoute('/admin/activities')({
  validateSearch: (s) => search.safeParse(s).data ?? {},
  beforeLoad: ({ context }) => {
    if (!context.activity.some((k) => k.endsWith('.read'))) throw notFound();
  },
  component: Activities,
});
const ops = (k: string) => tDynamic('ops.' + k);
const reward = (k: string) => tDynamic('rewards.' + k);
const guest = (k: string) => tDynamic('guest.admin.' + k);
const typeName = (k: string) =>
  k === 'daily' || k === 'once' ? reward(k) : ops(k);
const states = [
  'draft',
  'scheduled',
  'active',
  'paused',
  'day',
  'cap',
  'ended',
  'enabled',
  'disabled',
];
const statusName = (k: string) =>
  ['day', 'cap', 'enabled', 'disabled'].includes(k) ? ops(k) : reward(k);
type Row = {
  id: string;
  kind: string;
  name: string;
  audience: string;
  state: string;
  period: string;
  amount: string;
  progress?: ReactNode;
  detail: ReactNode;
  actions: ReactNode;
};
function picker(
  values: string[],
  value: string,
  label: (k: string) => string,
  select: (k: string) => void
) {
  return (
    <div className="flex flex-wrap gap-1">
      {values.map((v) => (
        <Button
          key={v}
          size="sm"
          variant={v === value ? 'default' : 'ghost'}
          aria-pressed={v === value}
          onClick={() => select(v)}
        >
          {label(v)}
        </Button>
      ))}
    </div>
  );
}
function Activities() {
  const { activity } = Route.useRouteContext(),
    s = Route.useSearch(),
    navigate = Route.useNavigate();
  const go = (next: typeof s, replace = false) =>
    void navigate({ search: next, replace });
  const can = (key: string) => activity.includes(key);
  const g = can('guest.read'),
    r = can('rewards.read'),
    signup = can('settings.read');
  const tabs = [
    'list',
    'overview',
    ...(g || r ? ['records'] : []),
    ...(g ? ['risk'] : []),
  ];
  const tab = tabs.includes(s.tab ?? '') ? s.tab! : 'list';
  const sections =
    tab === 'risk'
      ? ['policy', 'events', 'blocks']
      : tab === 'records'
        ? [...(r ? ['history'] : []), ...(g ? ['attempts', 'visitors'] : [])]
        : [];
  const section = sections.find((v) => v === s.section) ?? sections[0] ?? '';
  const kinds = [
    ...(g ? ['guest'] : []),
    ...(signup ? ['signup'] : []),
    ...(r ? ['daily', 'once'] : []),
  ];
  const kind = kinds.includes(s.kind ?? '') ? s.kind! : 'all';
  const [modal, show] = useState('');
  const zh = useCurrentLocale() === 'zh';
  const guestAdmin = useGuestAdmin(
    can,
    section,
    section === 'attempts' ? (s.campaign ?? '') : '',
    () => go({ kind: 'guest' }),
    (id) =>
      go({ tab: 'records', section: 'attempts', campaign: id || undefined })
  );
  const rewards = useRewardAdmin(
    can,
    section === 'history' && s.campaign !== 'paid' ? (s.campaign ?? '') : '',
    (id) =>
      go({ tab: 'records', section: 'history', campaign: id || undefined }),
    (createdKind) => {
      if (createdKind) go({ kind: createdKind });
    }
  );
  const config = useQuery({
    queryKey: ['admin-config'],
    queryFn: () => apiGet<Record<string, string>>('/api/admin/config'),
    enabled: signup,
  });
  const data = g ? guestAdmin.report.data : undefined;
  const totals = data
    ? Object.values(data.campaignStats).reduce(
        (acc, v) => ({
          spent: acc.spent + v.daySpent,
          success: acc.success + v.successAttempts,
          total: acc.total + v.totalAttempts,
        }),
        { spent: 0, success: 0, total: 0 }
      )
    : undefined;
  const now = Date.now();
  const rows: Row[] = [];
  const period = (c: { start: string; end: string }) =>
    formatDateTime(c.start) + ' – ' + formatDateTime(c.end);
  const action = (name: string, click: () => void, busy = false) => (
    <Button
      key={name}
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={click}
    >
      {name}
    </Button>
  );
  if (data)
    for (const item of data.campaigns) {
      const stat = data.campaignStats[item.id],
        budget = data.budgets.find((b) => b.id === item.id);
      const used = (budget?.spent ?? 0) + (budget?.held ?? 0);
      const state = campaignStatus(
        item,
        now,
        used >= item.budget ||
          data.budgets.some(
            (b) => b.id === 'site' && b.spent + b.held >= data.cfg.budget
          ),
        !!stat &&
          (stat.daySpent + stat.dayHeld >= item.dayBudget ||
            stat.dayCount >= item.dayCount)
      );
      const change = (status: 'ended' | 'active' | 'paused') => {
        if (status === 'ended' && !window.confirm(reward('confirm'))) return;
        if (
          status === 'active' &&
          !window.confirm(
            [
              ops('activate'),
              item.name,
              period(item),
              ops('uses') + ' ' + item.n,
              ops('budget') + ' ' + dollars(item.budget),
            ].join('\n')
          )
        )
          return;
        guestAdmin.save.mutate({ ...item, status });
      };
      const busy = guestAdmin.save.isPending;
      rows.push({
        id: 'guest:' + item.id,
        kind: 'guest',
        name: item.name,
        audience: ops('guests'),
        state:
          state === 'active' && (data.cfg.paused || !data.cfg.submit)
            ? 'disabled'
            : state,
        period: period(item),
        amount: ops('uses') + ' · ' + item.n,
        progress: (
          <Quota
            label={ops('budget')}
            used={used}
            limit={item.budget}
            detail={dollars(used) + ' / ' + dollars(item.budget)}
          />
        ),
        detail: <GuestDetail item={item} now={now} data={data} />,
        actions: can('promotions.write') && (
          <>
            {state !== 'ended' && (
              <>
                {action(reward('edit'), () => guestAdmin.edit(item), busy)}
                {item.status === 'active'
                  ? action(reward('pause'), () => change('paused'), busy)
                  : action(reward('publish'), () => change('active'), busy)}
                {action(reward('endAction'), () => change('ended'), busy)}
              </>
            )}
            {action(
              reward('copy'),
              () => {
                const { id, start, end } = fresh();
                guestAdmin.edit({
                  ...item,
                  id,
                  start,
                  end,
                  revision: 0,
                  status: 'draft',
                });
              },
              busy
            )}
          </>
        ),
      });
    }
  if (signup && config.data) {
    const values = signupValues(config.data);

    rows.push({
      id: 'signup',
      kind: 'signup',
      name: ops('signup'),
      audience: ops('newUsers'),
      period: ops('ongoing'),
      amount: values.initial_credits_amount + ' ' + ops('credit'),
      state: values.initial_credits_enabled === 'true' ? 'enabled' : 'disabled',
      detail: (
        <SignupBonus
          config={config.data}
          locked={false}
          write={can('settings.write')}
          close={() => show('')}
        />
      ),
      actions:
        can('settings.write') && action(reward('edit'), () => show('signup')),
    });
  }
  if (r)
    for (const item of rewards.query.data?.campaigns ?? []) {
      const state = rewardState(item, now);
      const name = zh ? item.zh : item.en;
      const run = (key: string) => {
        if (key === 'copy' || key === 'edit')
          return rewards.open(item, key === 'copy');
        if (key === 'end' && !window.confirm(reward('confirm'))) return;
        if (
          key === 'publish' &&
          !window.confirm(
            [
              ops('activate'),
              name,
              period(item),
              ops('credit') + ' +' + item.amount,
              reward('dailyCap') + ' ' + item.dailyCap,
              reward('totalCap') + ' ' + item.totalCap,
            ].join('\n')
          )
        )
          return;
        rewards.mutation.mutate({ action: key, row: item });
      };
      rows.push({
        id: 'reward:' + item.id,
        kind: item.kind,
        name,
        audience: ops('users'),
        period: period(item),
        amount: '+' + item.amount + ' ' + ops('credit'),
        state,
        detail: rewards.detail(item),
        progress: (
          <Quota
            label={reward('issued')}
            used={item.issued}
            limit={item.totalCap}
            detail={item.issued + ' / ' + item.totalCap}
          />
        ),
        actions: [
          ...(state === 'ended'
            ? []
            : ['edit', item.status === 'active' ? 'pause' : 'publish', 'end']),
          'copy',
        ]
          .filter((k) =>
            can(
              'rewards.' +
                (k === 'copy' ? 'create' : k === 'edit' ? 'update' : k)
            )
          )
          .map((k) =>
            action(
              reward(k === 'end' ? 'endAction' : k),
              () => run(k),
              rewards.mutation.isPending
            )
          ),
      });
    }
  const selected = rows.find((row) => row.id === modal);
  const visible = rows.filter(
    (row) =>
      (kind === 'all' || row.kind === kind) &&
      (!s.state || s.state === row.state) &&
      row.name.toLowerCase().includes(s.q?.trim().toLowerCase() ?? '')
  );
  const choices = kinds.filter((k) =>
    k === 'guest'
      ? data && can('promotions.write')
      : k === 'signup'
        ? config.data && can('settings.write')
        : rewards.query.data && can('rewards.create')
  );
  const queries = [
    ...(g ? [guestAdmin.report] : []),
    ...(r ? [rewards.query] : []),
    ...(signup ? [config] : []),
  ];
  const pending = queries.some((q) => q.isPending);
  const partial = pending || queries.some((q) => q.isError);
  return (
    <div className="min-w-0 space-y-5 p-3 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{ops('title')}</h1>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => queries.forEach((q) => void q.refetch())}
          >
            {reward('refresh')}
          </Button>
          {tab === 'list' && choices.length > 0 && (
            <Button onClick={() => show('new')}>＋ {reward('new')}</Button>
          )}
        </div>
      </header>
      {picker(tabs, tab, ops, (t) => go({ tab: t }))}
      {queries.map(
        (q, index) =>
          q.isError && (
            <p key={index} role="alert" className="text-destructive">
              {guest('refresh_failed')}{' '}
              {action(reward('refresh'), () => void q.refetch())}
            </p>
          )
      )}
      {pending && <p role="status">{guest('loading')}</p>}
      {tab === 'list' && (
        <>
          <div className="text-muted-foreground flex flex-wrap gap-5 text-sm">
            {['total', 'active', 'scheduled', 'paused'].map((key) => (
              <span key={key}>
                {key === 'total' ? ops(key) : reward(key)}{' '}
                <strong className="text-foreground">
                  {partial
                    ? '—'
                    : key === 'total'
                      ? rows.length
                      : rows.filter(
                          (row) =>
                            row.state === key ||
                            (key === 'active' && row.state === 'enabled')
                        ).length}
                </strong>
              </span>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {picker(
              ['all', ...kinds],
              kind,
              (k) => (k === 'all' ? reward('all') : typeName(k)),
              (k) => go({ kind: k })
            )}
            <div className="flex min-w-0 gap-2">
              <Input
                className="min-w-0 sm:w-52"
                placeholder={ops('search')}
                aria-label={ops('search')}
                value={s.q ?? ''}
                onChange={(e) =>
                  go({ ...s, q: e.target.value || undefined }, true)
                }
              />
              <select
                className="bg-background rounded-lg border px-2 text-sm"
                aria-label={ops('state')}
                value={s.state ?? ''}
                onChange={(e) =>
                  go({ ...s, state: e.target.value || undefined })
                }
              >
                <option value="">{ops('state')}</option>
                {states.map((k) => (
                  <option key={k} value={k}>
                    {statusName(k)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {data &&
            ['all', 'guest'].includes(kind) &&
            (data.cfg.paused || !data.cfg.submit) && (
              <p className="text-muted-foreground text-sm">{ops('stop')}</p>
            )}
          <div className="bg-card divide-y rounded-xl border text-sm">
            {visible.map((row) => (
              <article
                key={row.id}
                data-campaign={row.id}
                className="grid min-w-0 items-center gap-3 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,2fr)]"
              >
                <div className="min-w-0 space-y-1">
                  <button
                    type="button"
                    className="text-left text-base font-semibold break-all hover:underline"
                    onClick={() => show(row.id)}
                  >
                    {row.name}
                  </button>
                  <p className="text-muted-foreground">
                    {typeName(row.kind)} · {row.audience}
                  </p>
                  <p className="text-muted-foreground text-xs">{row.period}</p>
                </div>
                <div className="min-w-0 space-y-1">
                  <strong>{row.amount}</strong>
                  {row.progress}
                </div>
                <span
                  className={
                    'w-fit rounded-full px-2 py-1 text-xs font-medium ' +
                    (['active', 'enabled'].includes(row.state)
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : row.state === 'scheduled'
                        ? 'bg-blue-500/10 text-blue-600'
                        : row.state === 'paused'
                          ? 'bg-amber-500/15 text-amber-700'
                          : ['day', 'cap'].includes(row.state)
                            ? 'bg-violet-500/10 text-violet-600'
                            : 'bg-muted')
                  }
                >
                  {statusName(row.state)}
                </span>
                <div className="flex flex-wrap gap-1 md:col-span-3 xl:col-span-1">
                  {row.actions}
                </div>
              </article>
            ))}
            {!partial && !visible.length && (
              <p className="p-8 text-center">{ops('empty')}</p>
            )}
          </div>
        </>
      )}
      {tab === 'overview' && (
        <>
          {data && totals && (
            <>
              <h2>{ops('guest')}</h2>
              {guestAdmin.overview}
              <p>
                {ops('today')} · {data.today} ({data.cfg.zone}){' '}
                {dollars(totals.spent)} · {ops('success')} {totals.success} /{' '}
                {totals.total}
              </p>
            </>
          )}
          {r && rewards.query.data && (
            <>
              <h2>{ops('rewards')}</h2>
              {rewards.overview}
            </>
          )}
          {rows
            .filter((row) => row.kind === 'signup')
            .map((row) => (
              <Button
                key={row.id}
                variant="outline"
                onClick={() => show(row.id)}
              >
                {row.name} · {statusName(row.state)} · {row.amount}
              </Button>
            ))}
        </>
      )}
      {tab === 'risk' && guestAdmin.risk}
      {sections.length > 0 &&
        picker(
          sections,
          section,
          (k) =>
            k === 'history'
              ? reward('history')
              : guest(k === 'visitors' ? 'visitor_list' : k),
          (k) => go({ tab, section: k })
        )}
      {['attempts', 'visitors', 'events'].includes(section) && (
        <p className="text-muted-foreground text-xs">{ops('recent')}</p>
      )}
      {section === 'history' && r ? rewards.records : guestAdmin.panel}
      <Dialog
        open={modal === 'new' || !!selected}
        onOpenChange={(open) => {
          if (!open) show('');
        }}
      >
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
          aria-describedby={undefined}
        >
          <DialogTitle>{selected?.name ?? reward('new')}</DialogTitle>
          {modal === 'new' && (
            <div className="grid gap-3 sm:grid-cols-2">
              {choices.map((k) => (
                <Button
                  variant="outline"
                  className="h-16"
                  data-create={k}
                  key={k}
                  onClick={() => {
                    show(k === 'signup' ? 'signup' : '');
                    if (k === 'guest') guestAdmin.edit(fresh());
                    if (k === 'daily' || k === 'once')
                      rewards.open(undefined, false, k);
                  }}
                >
                  {typeName(k)}
                </Button>
              ))}
            </div>
          )}
          {selected?.detail}
          {selected && selected.kind !== 'signup' && (
            <Button
              onClick={() => {
                show('');
                go({
                  tab: 'records',
                  section: selected.kind === 'guest' ? 'attempts' : 'history',
                  campaign: selected.id.split(':')[1],
                });
              }}
            >
              {ops('records')}
            </Button>
          )}
        </DialogContent>
      </Dialog>
      {guestAdmin.dialogs}
      {r && rewards.dialogs}
    </div>
  );
}
