import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, notFound } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import { z } from 'zod';

import { tDynamic } from '@/core/i18n/dynamic';
import { useCurrentLocale } from '@/core/i18n/navigation';
import {
  campaignStatus,
  rewardState,
  signupValues,
} from '@/lib/activity-admin';
import { activityTiming, signupTiming } from '@/lib/activity-expiry';
import {
  activityFilterState,
  resolveActivityPolicy,
  type ActivityProposal,
} from '@/lib/activity-operations-v2';
import { adminErrorMessage } from '@/lib/admin-error-message';
import { apiGet } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent } from '@/components/ui/tabs';

import {
  adminFilterPair,
  adminSelect,
  SectionTabs,
} from './-activity-controls';
import { guestError, useGuestAdmin } from './-activity-guest';
import { ActivityOverview, type OverviewRow } from './-activity-overview';
import { ActivityPolicies } from './-activity-policies-v2';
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
import { ActivitySite } from './-activity-site-v2';
import {
  activityTypeId,
  typeName as activityTypeName,
  ActivityTypes,
  at,
  TypeContext,
  useActivityTypes,
  type ActivityKind,
  type ActivityType,
} from './-activity-types';
import {
  activityDrawer,
  localizeBilingualText,
  localizedActivityName,
  activityPeriod as period,
  StatusBadge,
  useActivityConfirmation,
} from './-activity-ui';
import {
  ActivityEditor,
  activitySelect,
  existingGuest,
  existingReward,
  ModeSummary,
  newActivity,
  policySummary,
  v2,
  type GuardedTemplate,
  type Template,
} from './-activity-v2';
import { GuestDetail } from './-guest-campaigns';
import { dollars, Quota, type GuestPolicy } from './-guest-shared';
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
    if (
      !context.activity.some(
        (k) => k.endsWith('.read') && k !== 'activities.read'
      )
    )
      throw notFound();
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
  <div className="bg-muted inline-flex max-w-full min-w-0 flex-wrap gap-1 rounded-lg">
    {values.map((v) => (
      <Button
        key={v}
        className="px-2 text-xs @max-[26rem]/filters:flex-[1_0_29%]"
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
  alternateName?: string;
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
  const canEditV2 = can('activities.read') && can('activities.write');
  const canList = g || r || packs || signup;
  const tabs = [
    ...(canList ? ['overview', 'list', 'types'] : []),
    ...(g || r ? ['records'] : []),
    ...(risk ? ['risk'] : []),
    ...(g ? ['settings'] : []),
    ...(canList ? ['archive'] : []),
  ];
  const oldSettingsLink =
    s.tab === 'risk' &&
    ['policy', 'blocks', 'events'].includes(s.section ?? '') &&
    g;
  const tab = oldSettingsLink
    ? 'settings'
    : tabs.includes(s.tab ?? '')
      ? s.tab!
      : !canList
        ? g || risk
          ? 'risk'
          : 'types'
        : s.state === 'ended'
          ? 'archive'
          : 'list';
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
  // Stay within the current admin scope. Switching activity tabs must not
  // discard the draft or apply it to a different revision on the next poll.
  const [siteDraft, setSiteDraft] = useState<GuestPolicy>();
  const confirmation = useActivityConfirmation();
  const [editor, setEditor] = useState<{
    initial: ActivityProposal;
    status: string;
    picker?: boolean;
  }>();
  const [cached, setCached] = useState<
    Partial<Record<GuardedTemplate, ActivityProposal>>
  >({});
  const [template, setTemplate] = useState<GuardedTemplate>('guest_trial');
  const [riskFocus, setRiskFocus] = useState<string>();
  const riskReturnFocus = useRef<string>(undefined);
  const activityTypes = useActivityTypes(canList, can);
  const guestAdmin = useGuestAdmin(
    can,
    section,
    section === 'attempts' ? (s.campaign ?? '') : '',
    (id) =>
      go({ tab: 'records', section: 'attempts', campaign: id || undefined })
  );
  const rewards = useRewardAdmin(
    can,
    section === 'history' && s.campaign !== 'paid' ? (s.campaign ?? '') : '',
    (id) =>
      go({ tab: 'records', section: 'history', campaign: id || undefined })
  );
  const pack = usePackAdmin(
    packs,
    packs && can('promotions.pack.write'),
    activityTypes.byId
  );
  const riskReport = useActivityRisk(risk);
  const riskWrite = useRiskWrite(riskReport);
  const riskData = risk && riskReport.isSuccess ? riskReport.data : undefined;
  const config = useQuery({
    queryKey: ['admin-config'],
    queryFn: () => apiGet<Record<string, string>>('/api/admin/config'),
    enabled: signup,
  });
  const data =
    g && guestAdmin.report.isSuccess ? guestAdmin.report.data : undefined;
  const guestReportReady = Boolean(data);
  const guestSection = ['security', 'blocks', 'events'].includes(
    s.section ?? ''
  )
    ? 'security'
    : 'access';
  const riskSection = s.section === 'legacy' ? 'legacy' : 'policies';
  useEffect(() => {
    if (tab !== 'settings' || !guestReportReady) return;
    if (s.section === 'policy')
      document.getElementById('guest-policy')?.focus();
    if (s.section === 'blocks' || s.section === 'events') {
      document.getElementById('guest-security')?.focus();
    }
  }, [tab, guestReportReady, s.section]);
  const configureGuest = () => {
    setRiskFocus(undefined);
    go({ tab: 'settings', section: 'policy' });
  };
  const siteBudget = data?.budgets.find((item) => item.id === 'site');
  const siteUsed = (siteBudget?.spent ?? 0) + (siteBudget?.held ?? 0);
  const guestStrip = data && (
    <div className="bg-card flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ModeSummary submit={data.cfg.submit} purchase={data.cfg.purchase} />
        {guestAdmin.status}
      </div>
      <div className="w-44 max-w-full">
        <Quota
          label={m['guest.admin.site_budget']()}
          used={siteUsed}
          limit={data.cfg.budget}
          detail={`${v2('remaining')} ${dollars(Math.max(0, data.cfg.budget - siteUsed))}`}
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
  const openEditor = (
    initial: ActivityProposal,
    status: string,
    picker = false
  ) => {
    show('');
    setEditor({ initial, status, picker });
    go({ tab: 'list' });
  };
  const copyActivity = (source: ActivityProposal) => {
    const guest = source.engine === 'guest_trial';
    const ref = (guest ? 'guest:' : 'reward:') + source.id;
    const registry = riskData?.registry;
    const binding = can('activity-risk.write')
      ? (source.binding ?? registry?.bindings[ref])
      : undefined;
    const id = crypto.randomUUID();
    const start = new Date(now).toISOString();
    const end = source.config.end
      ? new Date(now + 7 * 86_400_000).toISOString()
      : '';
    // Fixed expirations on copied rewards follow the new end, preserving
    // the original interval between the end and expiration.
    const expiryDelay =
      !guest && source.config.expiry === 'fixed' && end
        ? Date.parse(source.config.until) - Date.parse(source.config.end)
        : NaN;
    const common = { id, revision: 0, binding };
    openEditor(
      guest
        ? {
            ...source,
            ...common,
            guestPurchase:
              source.guestPurchase ??
              registry?.options?.[ref]?.guestPurchase ??
              false,
            config: { ...source.config, start, end, status: 'draft' },
          }
        : {
            ...source,
            ...common,
            config: {
              ...source.config,
              start,
              end,
              ...(expiryDelay >= 0
                ? {
                    until: new Date(
                      Date.parse(end) + expiryDelay
                    ).toISOString(),
                  }
                : {}),
            },
          },
      'draft'
    );
  };
  const configuredRule = (ref: string) => {
    const registry = riskData?.registry;
    return registry && resolveActivityPolicy(registry, registry.bindings[ref]);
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
    const ref = 'guest:' + item.id,
      typeId = activityTypeId(item, 'guest');
    const restricted =
      data?.cfg.paused ||
      !data?.cfg.submit ||
      data.ready?.network === false ||
      (data.cfg.challenge !== 'off' && data.ready?.verification === false) ||
      (configuredRule(ref) &&
        (!riskData?.ready.verification || !riskData.ready.network));
    const current =
      lifecycle === 'active' && restricted ? 'disabled' : lifecycle;
    const state = timing.archived ? 'ended' : current;
    const busy = guestAdmin.save.isPending;
    const guestName =
      localizeBilingualText(item.name, locale) || ops('unknownCampaign');
    const allowance = `${ops('uses')} · ${item.n} ${v2(item.daily ? 'usesPerDay' : 'usesTotal')}`;
    const change = (status: 'ended' | 'active' | 'paused' | 'delete') => {
      if (status === 'active')
        return openEditor(
          existingGuest(item, item.id, item.revision),
          item.status
        );
      confirmation.confirm({
        title:
          status === 'delete'
            ? v5('deleteDraft')
            : reward(status === 'paused' ? 'pause' : 'endAction'),
        name: guestName,
        summary: [
          period(item),
          allowance,
          `${ops('budget')} ${dollars(item.budget)}`,
        ],
        warning:
          status === 'delete'
            ? v5('deleteWarning')
            : status === 'ended'
              ? reward('confirm')
              : undefined,
        destructive: true,
        run: async () => {
          await guestAdmin.save.mutateAsync(
            status === 'delete'
              ? { action: 'delete', id: item.id, revision: item.revision }
              : { ...item, status }
          );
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
      audience: v2('guestAudience'),
      state,
      ...timing,
      end: item.end,
      period: period(item),
      amount: allowance,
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
              {canEditV2 &&
                (item.status !== 'active' || can('promotions.publish')) &&
                action(
                  reward('edit'),
                  () =>
                    openEditor(
                      existingGuest(item, item.id, item.revision),
                      item.status
                    ),
                  busy
                )}
              {item.status === 'active'
                ? action(reward('pause'), () => change('paused'), busy)
                : canEditV2 &&
                  can('promotions.publish') &&
                  action(
                    item.status === 'paused' ? v2('resume') : reward('publish'),
                    () => change('active'),
                    busy
                  )}
              {action(reward('endAction'), () => change('ended'), busy)}
              {item.status === 'draft' &&
                action(v5('deleteDraft'), () => change('delete'), busy)}
            </>
          )}
          {canEditV2 &&
            action(
              reward('copy'),
              () => copyActivity(existingGuest(item, item.id, item.revision)),
              busy
            )}
        </>
      ),
    });
  }
  if (signup && config.isSuccess) {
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
  for (const item of r && rewards.query.isSuccess
    ? rewards.query.data.campaigns
    : []) {
    const lifecycle = rewardState(item, now),
      timing = activityTiming(
        lifecycle,
        item.status === 'draft' ? '' : item.end,
        now
      );
    const state = timing.archived ? 'ended' : lifecycle;
    const name =
      localizedActivityName(locale, item.en, item.zh) || ops('unknownCampaign');
    const alternateName = localizedActivityName(
      locale === 'zh' ? 'en' : 'zh',
      item.en,
      item.zh
    );
    const ref = 'reward:' + item.id,
      typeId = activityTypeId(item, item.kind);
    const run = (key: string) => {
      if (key === 'copy')
        return copyActivity(existingReward(item, item.id, item.revision));
      if (key === 'edit' || key === 'publish')
        return openEditor(
          existingReward(item, item.id, item.revision),
          item.status
        );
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
        destructive: true,
        run: async () => {
          await rewards.mutation.mutateAsync({ action: key, row: item });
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
      alternateName: alternateName !== name ? alternateName : undefined,
      audience: item.memberOnly ? v2('memberAudience') : v2('verifiedAudience'),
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
        .filter(
          (k) =>
            (canEditV2 || !['copy', 'edit', 'publish'].includes(k)) &&
            (k !== 'publish' || can('rewards.update')) &&
            (k !== 'edit' ||
              item.status !== 'active' ||
              can('rewards.publish')) &&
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
              : k === 'publish' && item.status === 'paused'
                ? v2('resume')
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
          <p className="text-muted-foreground">{m['ops.pack.eligibility']()}</p>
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
                  if (!pack.report?.products.length) return show('no-products');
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
            (item.status === 'active' || can('promotions.pack.publish')) &&
            action(
              item.status === 'paused'
                ? v2('resume')
                : reward(item.status === 'active' ? 'pause' : 'publish'),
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
              if (!pack.report?.products.length) return show('no-products');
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
    ...(signup ? (['signup'] as const) : []),
  ];
  const kind = kinds.find((key) => key === s.kind) ?? '';
  const matching = rows.filter(
    (row) =>
      (row.kind !== 'signup' ||
        s.kind === 'signup' ||
        modal === 'signup' ||
        config.data?.initial_credits_enabled === 'true' ||
        Number(config.data?.initial_credits_amount) > 0) &&
      row.archived === archive &&
      (!kind || row.kind === kind) &&
      (!s.type || row.typeId === s.type) &&
      [row.name, row.alternateName].some((name) =>
        name?.toLowerCase().includes(s.q?.trim().toLowerCase() ?? '')
      )
  );
  const filterState = activityFilterState(s.state ?? '');
  const stateGroup = (row: Row, key: string) =>
    activityFilterState(row.state) === key;
  const visible =
    archive || !filterState
      ? matching
      : matching.filter((row) => stateGroup(row, filterState));
  const stateChoices = [
    '',
    'active',
    'scheduled',
    'paused',
    'draft',
    ...statuses.filter(
      (key) =>
        !['active', 'scheduled', 'paused', 'draft'].includes(key) &&
        (filterState === key ||
          matching.some((item) => activityFilterState(item.state) === key))
    ),
  ];
  const selected = rows.find((row) => row.id === modal);
  const signupRow = visible.find((row) => row.kind === 'signup');
  const canCreate = (item: ActivityType) =>
    item.engine === 'pack_bonus'
      ? !!pack.report?.products.length && can('promotions.pack.write')
      : item.engine === 'guest_trial'
        ? canEditV2 && !!data && can('promotions.write')
        : canEditV2 &&
          item.engine !== 'signup_bonus' &&
          !!rewards.query.data &&
          can('rewards.create');
  const create = (item: ActivityType) => {
    if (item.status !== 'active' || !canCreate(item)) return;
    show('');
    if (item.engine === 'guest_trial')
      openEditor(newActivity('guest_trial', item), 'draft');
    if (item.engine === 'pack_bonus') pack.open(null, false, item);
    if (item.engine === 'daily_checkin' || item.engine === 'once_claim')
      openEditor(newActivity(item.engine, item), 'draft');
  };
  const templates: Template[] = [
    ...(canEditV2 && g && can('promotions.write')
      ? (['guest_trial'] as const)
      : []),
    ...(canEditV2 && r && can('rewards.create')
      ? (['daily_checkin', 'once_claim'] as const)
      : []),
    ...(signup && can('settings.write') ? (['signup_bonus'] as const) : []),
    ...(packs && can('promotions.pack.write') ? (['pack_bonus'] as const) : []),
    ...(capabilities.billing && canEditV2 && r && can('rewards.create')
      ? (['member'] as const)
      : []),
  ];
  const openTemplate = (value: Template, stash?: ActivityProposal) => {
    if (stash) setCached((previous) => ({ ...previous, [template]: stash }));
    if (value === 'signup_bonus') {
      show('signup');
      return;
    }
    if (value === 'pack_bonus') {
      if (pack.report?.products.length) pack.open(null, false);
      else show('no-products');
      return;
    }
    setTemplate(value);
    openEditor(cached[value] ?? newActivity(value), 'draft', true);
  };
  const primary = ['list', 'risk', 'settings'].filter((key) =>
    tabs.includes(key)
  );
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
  const linkedActivity = riskData?.applicable.find(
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
  const siteRisk = (
    <ActivityRisk
      report={riskReport}
      activityTypes={activityTypes.byId}
      canWrite={can('activity-risk.write')}
      onActivity={(ref) => {
        if (!rows.some((row) => row.id === ref)) return false;
        show(ref);
        return true;
      }}
      focus={riskSection === 'legacy' ? riskFocus : undefined}
      linkSave={riskWrite}
      configureGuest={g && can('guest.configure') ? configureGuest : undefined}
    />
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
            variant="outline"
            onClick={() =>
              [...queries, activityTypes.query].forEach(
                (query) => void query.refetch()
              )
            }
          >
            {reward('refresh')}
          </Button>
          {['list', 'overview'].includes(tab) &&
            !editor &&
            templates.length > 0 && (
              <Button
                onClick={() => {
                  setCached({});
                  openTemplate(templates[0]);
                }}
              >
                ＋ {v2('new')}
              </Button>
            )}
        </div>
      </header>
      <nav
        aria-label={ops('title')}
        className="flex min-w-0 flex-wrap gap-x-2 border-b sm:gap-x-6"
      >
        {primary.map((key) => (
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
            {v2(
              key === 'list' ? 'management' : key === 'settings' ? 'site' : key
            )}
          </button>
        ))}
      </nav>
      {editor && (
        <ActivityEditor
          key={editor.initial.id}
          initial={editor.initial}
          template={editor.picker ? template : undefined}
          status={editor.status}
          riskReport={riskData}
          can={can}
          hidden={tab !== 'list'}
          types={activityTypes.items}
          onExit={() => {
            setEditor(undefined);
            setCached({});
          }}
          onSettings={configureGuest}
          onCopy={copyActivity}
          templateSelector={
            editor.picker
              ? (proposal) => (
                  <label className="block text-sm font-medium">
                    {v2('template')}
                    <select
                      aria-label={v2('template')}
                      className={activitySelect}
                      value={template}
                      onChange={(e) =>
                        openTemplate(e.target.value as Template, proposal)
                      }
                    >
                      {templates.map((value) => (
                        <option key={value} value={value}>
                          {v2(value)}
                        </option>
                      ))}
                    </select>
                  </label>
                )
              : undefined
          }
        />
      )}
      {!editor && !['settings', 'risk'].includes(tab) && (
        <div className="flex flex-wrap gap-1 sm:gap-2" aria-label={v2('more')}>
          {tabs
            .filter((key) => !primary.includes(key))
            .map((key) => (
              <Button
                key={key}
                className="max-sm:h-8 max-sm:flex-auto max-sm:px-1.5"
                variant={key === tab ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => go({ tab: key })}
              >
                {key === 'types' ? at('tab') : ops(key)}
              </Button>
            ))}
        </div>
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
      {((tab === 'list' && !editor) || archive) && (
        <>
          {!archive && guestStrip}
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
                  <span>{signupRow.audience}</span>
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
          {archive && (
            <header className="bg-card rounded-xl border p-4">
              <h2 className="font-semibold">{v5('archiveTitle')}</h2>
            </header>
          )}
          <div className="@container/filters flex flex-wrap items-center justify-between gap-2">
            {!archive &&
              picker(
                stateChoices,
                filterState,
                (key) =>
                  `${key ? statusName(key) : reward('all')} · ${key ? matching.filter((row) => stateGroup(row, key)).length : matching.length}`,
                (key) => go({ ...s, tab, state: key || undefined })
              )}
            <div
              className={`${adminFilterPair} w-full @min-[42rem]/filters:w-auto`}
            >
              <Input
                type="search"
                className="w-full min-w-0 @min-[42rem]/filters:w-48"
                placeholder={ops('search')}
                aria-label={ops('search')}
                value={s.q ?? ''}
                onChange={(e) =>
                  go({ ...s, tab, q: e.target.value || undefined }, true)
                }
              />
              <select
                className={`${adminSelect} w-full @min-[42rem]/filters:w-40`}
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
            {visible
              .filter((row) => row.kind !== 'signup')
              .map((row) => (
                <button
                  type="button"
                  key={row.id}
                  data-campaign={row.id}
                  onClick={() => show(row.id)}
                  className={`${grid} hover:bg-muted/45 min-h-14 w-full px-3 py-3 text-left text-sm sm:px-4`}
                >
                  <span className="min-w-0 break-words">
                    <strong>{row.name}</strong>
                    {row.alternateName && (
                      <span className="text-muted-foreground block text-xs wrap-anywhere">
                        {row.alternateName}
                      </span>
                    )}
                    {configuredRule(row.id) && (
                      <span className="text-muted-foreground block text-xs">
                        {policySummary(configuredRule(row.id)!)}
                      </span>
                    )}
                    <small className="text-muted-foreground block">
                      {row.typeLabel} · {row.audience}
                      <span className="sm:hidden">
                        {row.amount && ' · ' + row.amount}
                      </span>
                    </small>
                  </span>
                  <StatusBadge
                    state={row.state}
                    label={
                      row.kind === 'guest' && row.state === 'disabled'
                        ? v2('restricted')
                        : statusName(row.state)
                    }
                  />
                  <span className="hidden min-w-0 break-words sm:block">
                    {row.amount || '—'}
                  </span>
                  <span className="text-muted-foreground min-w-0 space-y-1 text-xs break-words">
                    <span className="block">{row.period}</span>
                    <ExpiryWarning hours={row.warning} />
                  </span>
                  <div className="min-w-0 text-xs">{row.progress ?? '—'}</div>
                  <span className="hidden items-center gap-1 text-sm font-medium lg:inline-flex">
                    {row.state === 'draft'
                      ? v2('continueSetup')
                      : row.state === 'paused'
                        ? v2('reviewResume')
                        : v5('details')}{' '}
                    <span aria-hidden="true">›</span>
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
      {tab === 'list' && !editor && templates.length > 0 && (
        <section className="space-y-2 border-t pt-3">
          <h2 className="text-sm font-semibold">{v2('templates')}</h2>
          <div className="flex flex-wrap gap-2">
            {templates.map((value) => (
              <Button
                key={value}
                size="sm"
                variant="outline"
                data-create={value}
                onClick={() => openTemplate(value)}
              >
                {v2(value)}
              </Button>
            ))}
          </div>
        </section>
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
                  <strong>{v2('boundPolicies')}</strong>
                  <span className="tabular-nums">
                    {riskData
                      ? riskData.applicable.filter(
                          (item) => !item.archived && configuredRule(item.ref)
                        ).length
                      : v5('statusUnknown')}
                  </span>
                  <strong>{v2('legacyPolicy')}</strong>
                  <StatusBadge
                    state={riskData?.policy.enabled ? 'active' : 'draft'}
                    label={v5(
                      riskData
                        ? riskData.policy.enabled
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
      {tab === 'settings' && g && data && (
        <Tabs
          value={guestSection}
          onValueChange={(value) =>
            go({ tab: 'settings', section: String(value) })
          }
          className="min-w-0 flex-col gap-4"
        >
          <SectionTabs
            label={v2('site')}
            items={[
              { value: 'access', label: v2('accessBudget') },
              { value: 'security', label: v2('guestSecurity') },
            ]}
          />
          <TabsContent value="access" keepMounted>
            <div id="guest-policy" tabIndex={-1}>
              <ActivitySite
                data={data}
                pending={siteDraft}
                onDraftChange={setSiteDraft}
                save={guestAdmin.save.mutateAsync}
                busy={guestAdmin.save.isPending}
                canWrite={can('guest.configure')}
                back={editor ? () => go({ tab: 'list' }) : undefined}
              />
            </div>
          </TabsContent>
          <TabsContent value="security">
            <div
              id="guest-security"
              tabIndex={-1}
              className="min-w-0 space-y-3"
            >
              <h2 className="text-xl font-semibold">{v5('guestSecurity')}</h2>
              {guestAdmin.risk}
              {guestAdmin.security}
            </div>
          </TabsContent>
        </Tabs>
      )}
      {tab === 'risk' &&
        risk &&
        (riskData ? (
          <Tabs
            value={riskSection}
            onValueChange={(value) => {
              setRiskFocus(undefined);
              go({ tab: 'risk', section: String(value) });
            }}
            className="min-w-0 flex-col gap-4"
          >
            <SectionTabs
              label={v2('risk')}
              items={[
                { value: 'policies', label: v2('policiesEvents') },
                { value: 'legacy', label: v2('legacyPolicy') },
              ]}
            />
            <TabsContent
              value="policies"
              keepMounted
              className="min-w-0 space-y-4"
            >
              <ActivityPolicies
                report={riskData}
                canWrite={can('activity-risk.write')}
                refresh={riskReport.refetch}
                open={show}
                canOpen={(ref) => rows.some((row) => row.id === ref)}
              />
            </TabsContent>
            <TabsContent value="legacy">{siteRisk}</TabsContent>
          </Tabs>
        ) : (
          siteRisk
        ))}
      <Dialog
        open={modal === 'no-products' || !!selected}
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
          {modal === 'no-products' && (
            <p role="status" className="text-sm">
              {v2('noProducts')}
            </p>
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
              {risk && riskData && !configuredRule(selected.id) && (
                <div className="bg-muted space-y-2 rounded-lg p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{v5('guard')}</strong>
                    {linkedActivity ? (
                      <RiskStatus data={riskData} item={linkedActivity} />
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
                          data={riskData}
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
                          go({ tab: 'risk', section: 'legacy' });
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
              {configuredRule(selected.id) && (
                <p className="bg-muted rounded-lg p-3 text-sm">
                  {policySummary(configuredRule(selected.id)!)}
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
      {pack.dialogs}
      {confirmation.dialog}
    </div>
  );
}
