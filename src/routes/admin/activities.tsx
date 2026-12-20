import { useEffect, useRef, useState, type ReactNode } from 'react';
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
import { activityTiming, signupTiming } from '@/lib/activity-expiry';
import { adminErrorMessage } from '@/lib/admin-error-message';
import { apiGet } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { guestError, useGuestAdmin } from './-activity-guest';
import { ActivityOverview, type OverviewRow } from './-activity-overview';
import { rewardError, useRewardAdmin } from './-activity-rewards';
import {
  ActivityRisk,
  RiskLinkButton,
  RiskSaveError,
  RiskStatus,
  useActivityRisk,
  useRiskWrite,
  v5,
} from './-activity-risk';
import {
  activityTypeId,
  typeName as activityTypeName,
  ActivityTypes,
  at,
  TypeContext,
  typeRiskLabel,
  useActivityTypes,
  type ActivityKind,
  type ActivityType,
} from './-activity-types';
import {
  activityDrawer,
  localizeBilingualText,
  localizedActivityName,
  StatusBadge,
  useActivityConfirmation,
} from './-activity-ui';
import { fresh, GuestDetail } from './-guest-campaigns';
import { dollars, Quota } from './-guest-shared';
import {
  ExpiryWarning,
  PackFigures,
  packProductName,
  packRowState,
  useActivityClock,
  usePackAdmin,
} from './-pack-promos';
import { SignupBonus } from './-signup-bonus';

const search = z
  .object({
    tab: z.string().optional(),
    kind: z.string().optional(),
    type: z.string().optional(),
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
  ['daily', 'once'].includes(k) ? reward(k) : ops(k);
const statuses = [
  'active',
  'scheduled',
  'paused',
  'draft',
  'day',
  'cap',
  'enabled',
  'disabled',
  'preview',
];
const statusName = (k: string) =>
  ['day', 'cap', 'enabled', 'disabled', 'preview'].includes(k)
    ? ops(k)
    : reward(k);
const utc = (value: string) =>
  Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    : '—';
const period = (c: { start: string; end: string }) =>
  c.end
    ? `${utc(c.start)} – ${utc(c.end)}`
    : `${ops('ongoing')} · ${utc(c.start)}`;
const grid =
  'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(5.8rem,.6fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,.9fr)] lg:grid-cols-[minmax(0,1.4fr)_minmax(5.8rem,.6fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,.9fr)_auto]';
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
const picker = (
  values: string[],
  value: string,
  label: (k: string) => string,
  select: (v: string) => void
) => (
  <div className="bg-muted inline-flex max-w-full min-w-0 flex-wrap gap-1 rounded-lg p-1">
    {values.map((v) => (
      <Button
        key={v}
        size="sm"
        variant={v === value ? 'secondary' : 'ghost'}
        aria-pressed={v === value}
        onClick={() => select(v)}
      >
        {label(v)}
      </Button>
    ))}
  </div>
);
type Row = OverviewRow & {
  audience: string;
  typeId: string;
  amount: string;
  warning: 24 | 72 | null;
  detail: ReactNode;
  actions: ReactNode;
};

function Activities() {
  const { activity } = Route.useRouteContext(),
    s = Route.useSearch(),
    navigate = Route.useNavigate();
  const go = (next: typeof s, replace = false) =>
    void navigate({ search: next, replace });
  const can = (key: string) => activity.includes(key);
  const g = can('guest.read'),
    r = can('rewards.read'),
    packs = can('promotions.read'),
    signup = can('settings.read'),
    risk = can('activity-risk.read');
  const canList = g || r || packs || signup;
  const tabs = [
    ...(canList ? ['overview', 'list'] : []),
    'types',
    ...(g || r ? ['records'] : []),
    ...(g || risk ? ['risk'] : []),
    ...(canList ? ['archive'] : []),
  ];
  const tab = tabs.includes(s.tab ?? '')
    ? s.tab!
    : !canList
      ? g || risk
        ? 'risk'
        : 'types'
      : s.state === 'ended'
        ? 'archive'
        : s.kind || s.type || s.q || s.state
          ? 'list'
          : 'overview';
  const archive = tab === 'archive';
  const sections =
    tab === 'records'
      ? [...(r ? ['history'] : []), ...(g ? ['attempts', 'visitors'] : [])]
      : [];
  const section = sections.includes(s.section ?? '')
    ? s.section!
    : (sections[0] ?? '');
  const locale = useCurrentLocale();
  const now = useActivityClock();
  const [modal, show] = useState('');
  const confirmation = useActivityConfirmation();
  const [linkWarning, setLinkWarning] = useState('');
  const [riskFocus, setRiskFocus] = useState<string>();
  const riskReturnFocus = useRef<string>(undefined);
  const activityTypes = useActivityTypes(true, can);
  const guestAdmin = useGuestAdmin(
    can,
    section,
    section === 'attempts' ? (s.campaign ?? '') : '',
    () => go({ tab: 'list', kind: 'guest' }),
    (id) =>
      go({ tab: 'records', section: 'attempts', campaign: id || undefined }),
    activityTypes.byId
  );
  const rewards = useRewardAdmin(
    can,
    section === 'history' && s.campaign !== 'paid' ? (s.campaign ?? '') : '',
    (id) =>
      go({ tab: 'records', section: 'history', campaign: id || undefined }),
    (created) => {
      if (created) go({ tab: 'list', kind: created });
    },
    activityTypes.byId
  );
  const pack = usePackAdmin(
    packs,
    packs && can('promotions.pack.write'),
    activityTypes.byId
  );
  const riskReport = useActivityRisk(risk);
  const riskWrite = useRiskWrite(riskReport);
  useEffect(() => {
    if (linkWarning && riskReport.data?.policy.refs.includes(linkWarning))
      setLinkWarning('');
  }, [linkWarning, riskReport.data]);
  const config = useQuery({
    queryKey: ['admin-config'],
    queryFn: () => apiGet<Record<string, string>>('/api/admin/config'),
    enabled: signup,
  });
  const data = g ? guestAdmin.report.data : undefined;
  const guestReportReady = Boolean(data);
  useEffect(() => {
    if (tab !== 'risk' || !guestReportReady) return;
    if (s.section === 'policy')
      document.getElementById('guest-policy')?.focus();
    if (s.section === 'blocks' || s.section === 'events') {
      document.getElementById('guest-security')?.focus();
    }
  }, [tab, guestReportReady, s.section]);
  const configureGuest = () => {
    setRiskFocus(undefined);
    if (tab === 'risk') document.getElementById('guest-policy')?.focus();
    go({ tab: 'risk', section: 'policy' });
  };
  const siteBudget = data?.budgets.find((item) => item.id === 'site');
  const siteUsed = (siteBudget?.spent ?? 0) + (siteBudget?.held ?? 0);
  const guestStrip = data && (
    <div className="bg-card flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <strong>{v5('guestStatus')}</strong>
        {guestAdmin.status}
      </div>
      <div className="w-44 max-w-full">
        <Quota
          label={m['guest.admin.site_budget']()}
          used={siteUsed}
          limit={data.cfg.budget}
          detail={`${dollars(siteUsed)} / ${dollars(data.cfg.budget)}`}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {action(v5('viewGuestSettings'), configureGuest)}
        {guestAdmin.pause}
      </div>
    </div>
  );
  const rows: Row[] = [];
  const typeLabel = (kind: ActivityKind, id = activityTypeId({}, kind)) => {
    const item = activityTypes.byId.get(id);
    return item ? activityTypeName(item, locale) : typeName(kind);
  };
  const riskOption = (typeId: string, ref: string) => {
    const report = riskReport.data;
    if (
      !risk ||
      !can('activity-risk.write') ||
      !report ||
      riskReport.isError ||
      report.policy.refs.includes(ref)
    )
      return undefined;
    return {
      label: at('linkOnEnable'),
      initial: activityTypes.byId.get(typeId)?.defaultRiskLink ?? false,
      hint: report.policy.enabled ? undefined : at('linkWhenOff'),
    };
  };
  const linkAfterEnable = async (ref: string) => {
    setLinkWarning('');
    try {
      const latest = await riskReport.refetch();
      if (!latest.isSuccess) throw latest.error;
      const { policy, applicable } = latest.data;
      if (policy.refs.includes(ref)) return;
      if (!applicable.some((item) => item.ref === ref && !item.archived))
        throw new Error('activity_risk_scope');
      await riskWrite.mutateAsync({ ...policy, refs: [...policy.refs, ref] });
    } catch {
      const latest = await riskReport.refetch();
      if (latest.isSuccess) riskWrite.reset();
      setLinkWarning(ref);
    }
  };

  for (const item of data?.campaigns ?? []) {
    const stats = data?.campaignStats[item.id],
      budget = data?.budgets.find((b) => b.id === item.id);
    const used = (budget?.spent ?? 0) + (budget?.held ?? 0),
      dayUsed = (stats?.daySpent ?? 0) + (stats?.dayHeld ?? 0);
    const lifecycle = campaignStatus(
      item,
      now,
      used >= item.budget ||
        (item.totalCount !== undefined &&
          (stats?.occupied ?? 0) >= item.totalCount) ||
        !!data?.budgets.some(
          (b) => b.id === 'site' && b.spent + b.held >= data.cfg.budget
        ),
      dayUsed >= item.dayBudget || (stats?.dayCount ?? 0) >= item.dayCount
    );
    const timing = activityTiming(
      lifecycle,
      item.status === 'draft' ? '' : item.end,
      now
    );
    const current =
      lifecycle === 'active' && (data?.cfg.paused || !data?.cfg.submit)
        ? 'disabled'
        : lifecycle;
    const state = timing.archived ? 'ended' : current;
    const busy = guestAdmin.save.isPending;
    const ref = 'guest:' + item.id,
      typeId = activityTypeId(item, 'guest');
    const guestName =
      localizeBilingualText(item.name, locale) || ops('unknownCampaign');
    const change = (status: 'ended' | 'active' | 'paused' | 'delete') => {
      if (status === 'paused') {
        guestAdmin.save.mutate({ ...item, status });
        return;
      }
      confirmation.confirm({
        title:
          status === 'delete'
            ? v5('deleteDraft')
            : reward(status === 'active' ? 'publish' : 'endAction'),
        name: guestName,
        summary: [
          period(item),
          `${ops('uses')} ${item.n}`,
          `${ops('budget')} ${dollars(item.budget)}`,
        ],
        warning:
          status === 'delete'
            ? v5('deleteWarning')
            : status === 'ended'
              ? reward('confirm')
              : undefined,
        destructive: status !== 'active',
        option: status === 'active' ? riskOption(typeId, ref) : undefined,
        run: async (link) => {
          await guestAdmin.save.mutateAsync(
            status === 'delete'
              ? { action: 'delete', id: item.id, revision: item.revision }
              : { ...item, status }
          );
          if (status === 'active' && link) await linkAfterEnable(ref);
        },
        message: guestError,
      });
    };
    rows.push({
      id: ref,
      typeId,
      kind: 'guest',
      typeLabel: typeLabel('guest', typeId),
      name: guestName,
      audience: ops('guests'),
      state,
      ...timing,
      end: item.end,
      period: period(item),
      amount: `${ops('uses')} · ${item.n}`,
      dailyQuota: `${dollars(dayUsed)} / ${dollars(item.dayBudget)}`,
      progress: (
        <Quota
          label={ops('budget')}
          used={used}
          limit={item.budget}
          detail={`${dollars(used)} / ${dollars(item.budget)}`}
        />
      ),
      detail: data && <GuestDetail item={item} now={now} data={data} />,
      actions: can('promotions.write') && (
        <>
          {state !== 'ended' && (
            <>
              {action(
                reward('edit'),
                () => {
                  show('');
                  guestAdmin.edit(item);
                },
                busy
              )}
              {item.status === 'active'
                ? action(reward('pause'), () => change('paused'), busy)
                : action(reward('publish'), () => change('active'), busy)}
              {action(reward('endAction'), () => change('ended'), busy)}
              {item.status === 'draft' &&
                action(v5('deleteDraft'), () => change('delete'), busy)}
            </>
          )}
          {action(
            reward('copy'),
            () => {
              const draft = fresh();
              show('');
              guestAdmin.edit({
                ...item,
                id: draft.id,
                start: draft.start,
                end: item.end ? new Date(now + 604_800_000).toISOString() : '',
                totalCount: item.totalCount ?? draft.totalCount,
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
    const { start, end, ...timing } = signupTiming(config.data, now);
    rows.push({
      id: 'signup',
      typeId: activityTypeId({}, 'signup'),
      kind: 'signup',
      typeLabel: typeLabel('signup'),
      name: ops('signup'),
      audience: ops('newUsers'),
      ...timing,
      archived: false,
      end,
      period: start && end ? period({ start, end }) : ops('ongoing'),
      amount: values.initial_credits_amount + ' ' + ops('credit'),
      detail: (
        <SignupBonus
          config={config.data}
          write={can('settings.write')}
          close={() => show('')}
        />
      ),
      actions: null,
    });
  }
  for (const item of r ? (rewards.query.data?.campaigns ?? []) : []) {
    const lifecycle = rewardState(item, now),
      timing = activityTiming(
        lifecycle,
        item.status === 'draft' ? '' : item.end,
        now
      );
    const state = timing.archived ? 'ended' : lifecycle;
    const name =
      localizedActivityName(locale, item.en, item.zh) || ops('unknownCampaign');
    const ref = 'reward:' + item.id,
      typeId = activityTypeId(item, item.kind);
    const run = (key: string) => {
      if (key === 'copy' || key === 'edit') {
        show('');
        return rewards.open(item, key === 'copy');
      }
      if (key === 'pause') {
        rewards.mutation.mutate({ action: key, row: item });
        return;
      }
      confirmation.confirm({
        title:
          key === 'delete'
            ? v5('deleteDraft')
            : reward(key === 'end' ? 'endAction' : key),
        name,
        summary: [
          period(item),
          `${ops('credit')} +${item.amount}`,
          `${reward('dailyCap')} ${item.dailyCap}`,
          `${reward('totalCap')} ${item.totalCap}`,
        ],
        warning:
          key === 'delete'
            ? v5('deleteWarning')
            : key === 'end'
              ? reward('confirm')
              : undefined,
        destructive: key !== 'publish',
        option: key === 'publish' ? riskOption(typeId, ref) : undefined,
        run: async (link) => {
          await rewards.mutation.mutateAsync({ action: key, row: item });
          if (key === 'publish' && link) await linkAfterEnable(ref);
        },
        message: (error) => rewardError(error, key === 'delete'),
      });
    };
    rows.push({
      id: ref,
      typeId,
      kind: item.kind,
      typeLabel: typeLabel(item.kind, typeId),
      name,
      audience: ops('users'),
      period: period(item),
      end: item.end,
      amount: `+${item.amount} ${ops('credit')}`,
      dailyQuota: `${item.today} / ${item.dailyCap} ${ops('credit')}`,
      state,
      ...timing,
      detail: rewards.detail(item),
      progress: (
        <Quota
          label={reward('issued')}
          used={item.issued}
          limit={item.totalCap}
          detail={`${item.issued} / ${item.totalCap} ${ops('credit')}`}
        />
      ),
      actions: [
        ...(state === 'ended'
          ? []
          : [
              'edit',
              item.status === 'active' ? 'pause' : 'publish',
              'end',
              ...(item.status === 'draft' ? ['delete'] : []),
            ]),
        'copy',
      ]
        .filter((k) =>
          can(
            'rewards.' +
              (k === 'copy'
                ? 'create'
                : k === 'edit'
                  ? 'update'
                  : k === 'delete'
                    ? 'end'
                    : k)
          )
        )
        .map((k) =>
          action(
            k === 'delete'
              ? v5('deleteDraft')
              : reward(k === 'end' ? 'endAction' : k),
            () => run(k),
            rewards.mutation.isPending
          )
        ),
    });
  }
  for (const item of packs ? (pack.report?.items ?? []) : []) {
    const bonuses = Object.entries(item.bonuses).filter(
      ([, bonus]) => bonus > 0
    );
    const timing = packRowState(item, now),
      typeId = activityTypeId(item, 'purchase'),
      used = item.held + item.spent,
      packName =
        localizeBilingualText(item.name, locale) || ops('unknownCampaign');
    rows.push({
      id: 'pack:' + item.id,
      typeId,
      kind: 'purchase',
      typeLabel: typeLabel('purchase', typeId),
      name: packName,
      audience: m['ops.pack.audience'](),
      ...timing,
      end: item.end,
      period: period(item),
      amount:
        '+' +
        bonuses.map(([, amount]) => amount).join(' / ') +
        ' ' +
        ops('credit'),
      progress: (
        <Quota
          label={m['ops.pack.cap']()}
          used={used}
          limit={item.cap}
          detail={`${used} / ${item.cap} ${ops('credit')}`}
        />
      ),
      detail: (
        <div className="space-y-2 text-sm">
          <ul className="space-y-1">
            {bonuses.map(([id, bonus]) => (
              <li key={id}>
                {packProductName(pack.report?.products, id)} +{bonus}
              </li>
            ))}
          </ul>
          <PackFigures {...item} />
          <p>{m['ops.pack.settlement']()}</p>
        </div>
      ),
      actions: can('promotions.pack.write') && (
        <>
          {item.status === 'draft' && (
            <>
              {action(
                reward('edit'),
                () => {
                  show('');
                  pack.open(item, true);
                },
                pack.busy
              )}
              {action(
                v5('deleteDraft'),
                () => pack.change('delete', item),
                pack.busy
              )}
            </>
          )}
          {!timing.archived &&
            action(
              reward(item.status === 'active' ? 'pause' : 'publish'),
              () =>
                pack.change(
                  item.status === 'active' ? 'pause' : 'publish',
                  item
                ),
              pack.busy
            )}
          {!timing.archived &&
            action(
              reward('endAction'),
              () => pack.change('end', item),
              pack.busy
            )}
          {action(
            reward('copy'),
            () => {
              show('');
              pack.open(item);
            },
            pack.busy
          )}
        </>
      ),
    });
  }

  const kinds: ActivityKind[] = [
    ...(r ? (['daily', 'once'] as const) : []),
    ...(g ? (['guest'] as const) : []),
    ...(packs ? (['purchase'] as const) : []),
  ];
  const kind = kinds.find((key) => key === s.kind) ?? '';
  const matching = rows.filter(
    (row) =>
      row.kind !== 'signup' &&
      row.archived === archive &&
      (!kind || row.kind === kind) &&
      (!s.type || row.typeId === s.type) &&
      row.name.toLowerCase().includes(s.q?.trim().toLowerCase() ?? '')
  );
  const stateGroup = (row: Row, key: string) =>
    row.state === key ||
    (key === 'active' && ['enabled', 'day', 'cap'].includes(row.state)) ||
    (key === 'paused' && row.state === 'disabled');
  const visible =
    archive || !s.state
      ? matching
      : matching.filter((row) => stateGroup(row, s.state!));
  const stateChoices = [
    '',
    'active',
    'scheduled',
    'paused',
    'draft',
    ...statuses.filter(
      (key) =>
        !['active', 'scheduled', 'paused', 'draft'].includes(key) &&
        (s.state === key || matching.some((item) => item.state === key))
    ),
  ];
  const selected = rows.find((row) => row.id === modal);
  const signupRow = rows.find((row) => row.kind === 'signup');
  const canCreate = (item: ActivityType) =>
    item.engine === 'pack_bonus'
      ? !!pack.report?.products.length && can('promotions.pack.write')
      : item.engine === 'guest_trial'
        ? !!data && can('promotions.write')
        : item.engine !== 'signup_bonus' &&
          !!rewards.query.data &&
          can('rewards.create');
  const choices = activityTypes.items
    .filter((item) => item.status === 'active' && canCreate(item))
    .sort((a, b) => Number(a.builtin) - Number(b.builtin));
  const create = (item: ActivityType) => {
    if (item.status !== 'active' || !canCreate(item)) return;
    show('');
    if (item.engine === 'guest_trial') guestAdmin.edit(fresh(item));
    if (item.engine === 'pack_bonus') pack.open(null, false, item);
    if (item.engine === 'daily_checkin' || item.engine === 'once_claim')
      rewards.open(
        undefined,
        false,
        item.engine === 'daily_checkin' ? 'daily' : 'once',
        item
      );
  };
  const filterTypes = activityTypes.items.filter((item) => !item.builtin);
  const queries = [
    ...(g ? [guestAdmin.report] : []),
    ...(r ? [rewards.query] : []),
    ...(signup ? [config] : []),
    ...(packs ? [pack.query] : []),
    ...(risk ? [riskReport] : []),
  ];
  const visibleQueries =
    tab === 'types'
      ? []
      : tab === 'risk'
        ? g
          ? [guestAdmin.report]
          : []
        : queries.filter((query) => query !== riskReport);
  const pending = visibleQueries.some((query) => query.isPending);
  const linkedActivity = riskReport.data?.applicable.find(
    ({ ref }) => ref === selected?.id
  );
  const packTotals =
    pack.report &&
    pack.report.items.reduce(
      (v, item) => ({
        held: v.held + (item?.held ?? 0),
        spent: v.spent + (item?.spent ?? 0),
      }),
      { held: 0, spent: 0 }
    );
  const canRecords =
    selected && ['guest', 'daily', 'once'].includes(selected.kind);
  const submenu =
    sections.length > 0 &&
    picker(
      sections,
      section,
      (key) =>
        key === 'history'
          ? reward(key)
          : guest(key === 'visitors' ? 'visitor_list' : key),
      (key) => go({ tab, section: key })
    );
  const records = (
    <>
      {submenu}
      {['attempts', 'visitors', 'events'].includes(section) && (
        <p className="text-muted-foreground text-xs">{ops('recent')}</p>
      )}
      {section === 'history' && r ? rewards.records : guestAdmin.panel}
    </>
  );
  return (
    <div className="mx-auto max-w-[1250px] min-w-0 space-y-4 p-3 sm:p-5 lg:p-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          {ops('title')}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              [...queries, activityTypes.query].forEach(
                (query) => void query.refetch()
              )
            }
          >
            {reward('refresh')}
          </Button>
          {['list', 'overview'].includes(tab) && choices.length > 0 && (
            <Button size="sm" onClick={() => show('new')}>
              ＋ {reward('new')}
            </Button>
          )}
        </div>
      </header>
      <nav
        aria-label={ops('title')}
        className="flex min-w-0 flex-wrap gap-x-2 border-b sm:gap-x-6"
      >
        {tabs.map((key) => (
          <button
            type="button"
            key={key}
            aria-current={tab === key ? 'page' : undefined}
            className={
              'min-h-11 shrink-0 border-b-2 px-1 text-sm ' +
              (tab === key
                ? 'border-current font-semibold'
                : 'text-muted-foreground border-transparent')
            }
            onClick={() => {
              setRiskFocus(undefined);
              go({ tab: key });
            }}
          >
            {key === 'risk'
              ? v5('risk')
              : key === 'types'
                ? at('tab')
                : ops(key)}
          </button>
        ))}
      </nav>
      {linkWarning && linkWarning !== selected?.id && (
        <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">
          {at('linkAfterEnableFailed')}
        </p>
      )}
      {visibleQueries.map(
        (query, idx) =>
          query.isError && (
            <p role="alert" key={idx} className="text-destructive text-sm">
              {adminErrorMessage(
                query.error,
                m['guest.admin.refresh_failed']()
              )}{' '}
              {action(reward('refresh'), () => void query.refetch())}
            </p>
          )
      )}
      {pending && (
        <p role="status" className="text-muted-foreground text-sm">
          {guest('loading')}
        </p>
      )}
      {(tab === 'list' || archive) && (
        <>
          {!archive && signupRow && (
            <section
              data-campaign="signup"
              className="bg-card flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
            >
              <div className="min-w-0 space-y-1">
                <h2 className="font-semibold">{signupRow.name}</h2>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <StatusBadge
                    state={signupRow.state}
                    label={statusName(signupRow.state)}
                  />
                  {!['enabled', 'disabled'].includes(signupRow.state) && (
                    <span>
                      {v5('signupSwitch')} ·{' '}
                      {signupValues(config.data!).initial_credits_enabled ===
                      'true'
                        ? v5('enabled')
                        : v5('disabled')}
                    </span>
                  )}
                  <span>{signupRow.amount}</span>
                </div>
                <p className="text-muted-foreground text-xs break-words">
                  {signupRow.period}
                </p>
              </div>
              {action(
                can('settings.write') ? v5('editSchedule') : v5('details'),
                () => show('signup')
              )}
            </section>
          )}
          {!archive && guestStrip}
          {archive && (
            <header className="bg-card rounded-xl border p-4">
              <h2 className="font-semibold">{v5('archiveTitle')}</h2>
            </header>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!archive &&
              picker(
                stateChoices,
                s.state ?? '',
                (key) =>
                  `${key ? statusName(key) : reward('all')} · ${key ? matching.filter((row) => stateGroup(row, key)).length : matching.length}`,
                (key) => go({ ...s, tab, state: key || undefined })
              )}
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Input
                type="search"
                className="w-40 min-w-0 sm:w-48"
                placeholder={ops('search')}
                aria-label={ops('search')}
                value={s.q ?? ''}
                onChange={(e) =>
                  go({ ...s, tab, q: e.target.value || undefined }, true)
                }
              />
              <select
                className="bg-background min-h-8 max-w-full min-w-0 rounded-lg border px-2 text-sm"
                aria-label={v5('type')}
                value={s.type ?? kind}
                onChange={(e) => {
                  const value = e.target.value || undefined;
                  const nextKind = kinds.find((key) => key === value);
                  go({
                    ...s,
                    tab,
                    kind: nextKind,
                    type: nextKind ? undefined : value,
                  });
                }}
              >
                <option value="">{v5('allTypes')}</option>
                {filterTypes.length > 0 && (
                  <optgroup label={at('custom')}>
                    {filterTypes.map((item) => (
                      <option key={item.id} value={item.id}>
                        {activityTypeName(item, locale)}
                      </option>
                    ))}
                  </optgroup>
                )}
                {s.type && !filterTypes.some((item) => item.id === s.type) && (
                  <option value={s.type}>{at('unavailableType')}</option>
                )}
                <optgroup label={at('builtins')}>
                  {kinds.map((key) => (
                    <option key={key} value={key}>
                      {typeLabel(key)}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>
          {pack.error}
          <section
            className="bg-card min-w-0 divide-y overflow-hidden rounded-xl border"
            aria-label={ops(archive ? 'archive' : 'list')}
          >
            <div
              className={`${grid} bg-muted/60 text-muted-foreground hidden px-4 py-2 text-xs sm:grid`}
              aria-hidden="true"
            >
              <span>{v5('activity')}</span>
              <span>{ops('state')}</span>
              <span>{v5('rule')}</span>
              <span>{v5('time')}</span>
              <span>{v5('quotas')}</span>
              <span className="hidden lg:block">{v5('details')}</span>
            </div>
            {visible.map((row) => (
              <button
                type="button"
                key={row.id}
                data-campaign={row.id}
                onClick={() => show(row.id)}
                className={`${grid} hover:bg-muted/45 min-h-14 w-full px-3 py-3 text-left text-sm sm:px-4`}
              >
                <span className="min-w-0 break-words">
                  <strong>{row.name}</strong>
                  <small className="text-muted-foreground block">
                    {row.typeLabel}
                    <span className="sm:hidden">
                      {row.amount && ' · ' + row.amount}
                    </span>
                  </small>
                </span>
                <StatusBadge state={row.state} label={statusName(row.state)} />
                <span className="hidden min-w-0 break-words sm:block">
                  {row.amount || '—'}
                </span>
                <span className="text-muted-foreground min-w-0 space-y-1 text-xs break-words">
                  <span className="block">{row.period}</span>
                  <ExpiryWarning hours={row.warning} />
                </span>
                <div className="min-w-0 text-xs">{row.progress ?? '—'}</div>
                <span className="hidden items-center gap-1 text-sm font-medium lg:inline-flex">
                  {v5('details')} <span aria-hidden="true">›</span>
                </span>
              </button>
            ))}
            {!pending && visible.length === 0 && (
              <p className="p-6 text-center text-sm">
                {ops('empty')} {action(v5('clear'), () => go({ tab }))}
              </p>
            )}
          </section>
        </>
      )}
      {tab === 'overview' && (
        <ActivityOverview
          rewards={r ? rewards.query.data?.trend : undefined}
          visitors={data?.trend}
          packs={packTotals}
          security={
            <div className="bg-card flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border p-3 text-sm">
              {risk && (
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{v5('guard')}</strong>
                  <StatusBadge
                    state={riskReport.data?.policy.enabled ? 'active' : 'draft'}
                    label={v5(
                      riskReport.data
                        ? riskReport.data.policy.enabled
                          ? 'enabled'
                          : 'disabled'
                        : 'statusUnknown'
                    )}
                  />
                  {action(v5('configure'), () => go({ tab: 'risk' }))}
                </div>
              )}
              {g && (
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{v5('guestStatus')}</strong>
                  {guestAdmin.status ?? (
                    <StatusBadge state="draft" label={v5('statusUnknown')} />
                  )}
                  {action(v5('viewGuestSettings'), configureGuest)}
                </div>
              )}
            </div>
          }
          rows={rows.filter((row) => row.kind !== 'signup')}
          open={show}
          list={() => go({ tab: 'list' })}
          records={g || r ? () => go({ tab: 'records' }) : undefined}
          status={statusName}
        />
      )}
      {tab === 'types' && (
        <ActivityTypes
          registry={activityTypes}
          packProducts={pack.report?.products}
          canCreate={canCreate}
          createActivity={create}
        />
      )}
      {tab === 'records' && records}
      {tab === 'risk' && (
        <>
          {risk && (
            <ActivityRisk
              report={riskReport}
              activityTypes={activityTypes.byId}
              canWrite={can('activity-risk.write')}
              onActivity={(ref) => {
                if (!rows.some((row) => row.id === ref)) return false;
                show(ref);
                return true;
              }}
              focus={riskFocus}
              linkSave={riskWrite}
              configureGuest={
                g && can('guest.configure') ? configureGuest : undefined
              }
            />
          )}
          {g && data && (
            <>
              <section
                id="guest-policy"
                tabIndex={-1}
                className="bg-card min-w-0 space-y-4 rounded-xl border p-3 sm:p-4"
              >
                <header className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-semibold">
                      {v5('guestConfiguration')}
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {guestAdmin.status}
                    {guestAdmin.pause}
                  </div>
                </header>
                {guestAdmin.risk}
                {guestAdmin.policy}
                {guestAdmin.save.error && (
                  <p role="alert" className="text-destructive text-sm">
                    {guestError(guestAdmin.save.error)}
                  </p>
                )}
              </section>
              <section
                id="guest-security"
                tabIndex={-1}
                className="bg-card min-w-0 space-y-4 rounded-xl border p-3 sm:p-4"
              >
                <h2 className="font-semibold">{v5('guestSecurity')}</h2>
                {guestAdmin.security}
              </section>
            </>
          )}
        </>
      )}
      <Dialog
        open={modal === 'new' || !!selected}
        onOpenChange={(open) => {
          if (!open) show('');
        }}
      >
        <DialogContent
          className={activityDrawer}
          aria-describedby={undefined}
          finalFocus={() => {
            const target = riskReturnFocus.current;
            riskReturnFocus.current = undefined;
            return target
              ? (document.getElementById('risk-row-' + target) ?? false)
              : true;
          }}
        >
          <DialogTitle>{selected?.name ?? reward('new')}</DialogTitle>
          {modal === 'new' && (
            <div className="space-y-2">
              {choices.map((item) => (
                <Button
                  key={item.id}
                  data-create={
                    item.builtin
                      ? Object.entries({
                          guest: 'guest_trial',
                          daily: 'daily_checkin',
                          once: 'once_claim',
                          purchase: 'pack_bonus',
                        }).find(([, value]) => value === item.engine)?.[0]
                      : item.id
                  }
                  variant="outline"
                  className="h-auto min-h-12 w-full justify-between whitespace-normal"
                  onClick={() => create(item)}
                >
                  <span className="min-w-0 space-y-1 py-1 text-left [overflow-wrap:anywhere]">
                    <strong className="block">
                      {activityTypeName(item, locale)}
                    </strong>
                    <small className="text-muted-foreground block">
                      {typeRiskLabel(item)}
                    </small>
                  </span>
                  <span aria-hidden="true">›</span>
                </Button>
              ))}
            </div>
          )}
          {selected && (
            <>
              <div className="space-y-2 text-sm">
                <StatusBadge
                  state={selected.state}
                  label={statusName(selected.state)}
                />
                <p className="text-muted-foreground">
                  {selected.audience} · {selected.period}
                </p>
              </div>
              <TypeContext
                type={activityTypes.byId.get(selected.typeId)}
                id={selected.typeId}
              />
              {risk && riskReport.data && (
                <div className="bg-muted space-y-2 rounded-lg p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{v5('guard')}</strong>
                    {linkedActivity ? (
                      <RiskStatus
                        data={riskReport.data}
                        item={linkedActivity}
                      />
                    ) : (
                      <StatusBadge
                        state="unlinked"
                        label={v5(canRecords ? 'unlinked' : 'notApplicable')}
                      />
                    )}
                  </div>
                  {linkedActivity && !linkedActivity.archived && (
                    <div className="flex flex-wrap gap-2">
                      {can('activity-risk.write') && (
                        <RiskLinkButton
                          data={riskReport.data}
                          item={linkedActivity}
                          save={riskWrite}
                        />
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          riskReturnFocus.current = linkedActivity.ref;
                          setRiskFocus(linkedActivity.ref);
                          show('');
                          go({ tab: 'risk' });
                        }}
                      >
                        {v5('configure')} ›
                      </Button>
                    </div>
                  )}
                  <RiskSaveError
                    error={riskWrite.error}
                    refresh={async () => {
                      const latest = await riskReport.refetch();
                      if (latest.isSuccess) riskWrite.reset();
                      return latest.isSuccess;
                    }}
                  />
                </div>
              )}
              {linkWarning === selected.id && (
                <p
                  role="alert"
                  className="text-sm text-amber-800 dark:text-amber-300"
                >
                  {at('linkAfterEnableFailed')}
                </p>
              )}
              {selected.detail}
              {selected.kind === 'purchase' ? (
                pack.error
              ) : canRecords &&
                selected.kind !== 'guest' &&
                rewards.mutation.error ? (
                <p role="alert" className="text-destructive text-sm">
                  {rewardError(rewards.mutation.error)}
                </p>
              ) : null}
              <footer className="bg-background sticky bottom-0 mt-auto flex flex-wrap items-center justify-end gap-2 border-t py-3">
                {canRecords &&
                  action(ops('records'), () => {
                    show('');
                    go({
                      tab: 'records',
                      section:
                        selected.kind === 'guest' ? 'attempts' : 'history',
                      campaign: selected.id.split(':')[1],
                    });
                  })}
                {selected.actions}
              </footer>
            </>
          )}
        </DialogContent>
      </Dialog>
      {guestAdmin.dialogs}
      {r && rewards.dialogs}
      {pack.dialogs}
      {confirmation.dialog}
    </div>
  );
}
