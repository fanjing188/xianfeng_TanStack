import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useForm, useStore } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { capabilities } from '@/product/capabilities';
import { toolCopy, tools } from '@/product/tools';
import { FlaskConical } from 'lucide-react';
import { toast } from 'sonner';

import { tDynamic } from '@/core/i18n/dynamic';
import { useCurrentLocale } from '@/core/i18n/navigation';
import { imageTools } from '@/config/ai-tools';
import {
  activityBlockers,
  activityInputIssue,
  type RiskReport,
} from '@/lib/activity-admin';
import {
  activityPolicyPresets,
  activityPolicyRule,
  activityProposal,
  cleanScope,
  defaultActivityBinding,
  operatingMode,
  resolveActivityPolicy,
  selectableTrialTools,
  type ActivityPolicyBinding,
  type ActivityPolicyRule,
  type ActivityProposal,
  type ParticipationSample,
} from '@/lib/activity-operations-v2';
import { builtinActivityTypeId } from '@/lib/activity-types';
import { adminErrorMessage } from '@/lib/admin-error-message';
import { ApiError, apiPost } from '@/lib/api-client';
import { campaignSchema } from '@/lib/guest-policy';
import {
  rewardConfig,
  rewardValidityDays,
  type Reward,
  type RewardConfig,
} from '@/lib/rewards';
import { m, m as publicMessages } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent } from '@/components/ui/tabs';

import {
  AdminDetailDialog,
  adminSelectField,
  SectionTabs,
} from './-activity-controls';
import {
  activityTypesKey,
  rewardTypeDefaults,
  submittedType,
  typeName,
  type ActivityType,
} from './-activity-types';
import {
  ActivityDateInput,
  activityPeriod,
  activityUtc,
  useActivityConfirmation,
} from './-activity-ui';
import { fresh } from './-guest-campaigns';
import { dollars, toolName } from './-guest-shared';

export const v2 = (key: string) => tDynamic('ops.v2.' + key);
const endpoint = '/api/admin/activities-v2';
export const activityPanel =
  'bg-card min-w-0 space-y-4 rounded-xl border p-4 sm:p-6';
export const activityColumns =
  'grid min-w-0 items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]';
export const activitySelect = `${adminSelectField} mt-1`;
const dayMs = 86_400_000;
const trialTools = selectableTrialTools(
  tools,
  imageTools.tools.map(({ id }) => id)
);
export type Template =
  | 'guest_trial'
  | 'daily_checkin'
  | 'once_claim'
  | 'member'
  | 'pack_bonus'
  | 'signup_bonus';
export type GuardedTemplate = Exclude<Template, 'signup_bonus' | 'pack_bonus'>;
export function newActivity(
  template: GuardedTemplate,
  type?: ActivityType
): ActivityProposal {
  const start = new Date().toISOString();
  const end = new Date(Date.parse(start) + 7 * dayMs).toISOString();
  if (template === 'guest_trial') {
    const { id, revision, ...config } = fresh(type);
    return {
      id,
      revision,
      engine: template,
      config: {
        ...config,
        name: publicMessages['ops.v2.guest_trial'](),
        start,
        end,
        tools: config.tools.length
          ? config.tools
          : trialTools.length === 1
            ? trialTools
            : [],
      },
    };
  }
  const kind = template === 'daily_checkin' ? 'daily' : 'once';
  const name = publicMessages[`ops.v2.${template}`]();
  const defaults = rewardTypeDefaults.safeParse(type?.defaults);
  const config = {
    kind,
    en: name,
    zh: name,
    descriptionEn: '',
    descriptionZh: '',
    image: '',
    start,
    end,
    offset: 480,
    amount: 5,
    dailyCap: 500,
    totalCap: 3500,
    sort: 0,
    expiry: 'days',
    days: 7,
    until: '',
    ...defaults.data,
    ...submittedType(type?.id),
  } as const;
  return {
    id: crypto.randomUUID(),
    revision: 0,
    engine: kind === 'daily' ? 'daily_checkin' : 'once_claim',
    memberOnly: template === 'member',
    config: {
      ...config,
      until: config.expiry === 'fixed' ? end : config.until,
    },
  };
}
export function existingGuest(
  item: unknown,
  id: string,
  revision: number
): ActivityProposal {
  const config = campaignSchema.strip().parse(item);
  return { engine: 'guest_trial', id, revision, config };
}
export function existingReward(
  item: Reward,
  id: string,
  revision: number
): ActivityProposal {
  const config = rewardConfig.strip().parse(item);
  return {
    engine: config.kind === 'daily' ? 'daily_checkin' : 'once_claim',
    id,
    revision,
    memberOnly: item.memberOnly,
    config,
  };
}
export function activityError(error: unknown) {
  if (!(error instanceof ApiError)) return v2('unknown');
  if (error.httpStatus === 403) return v2('permission');
  if (error.message === 'signup_bonus_conflict') return v2('staleSignup');
  if (
    [
      'conflict',
      'reward_conflict',
      'activity_changed',
      'activity_confirmation_changed',
      'activity_policy_conflict',
      'activity_risk_conflict',
    ].includes(error.message)
  )
    return v2('changed');
  const key = 'ops.v2.' + error.message;
  const label = tDynamic(key);
  return label === key
    ? adminErrorMessage(error, m['ops.v2.unknown']())
    : label;
}

type Review = {
  blockers: string[];
  warnings: string[];
  confirmation: string;
  ceiling: number;
  siteBudgetLow?: boolean;
  binding?: ActivityPolicyBinding;
  policy?: ActivityPolicyRule;
  status: string;
  options: { memberOnly?: boolean; guestPurchase?: boolean };
  siteCheckoutForLegacyTrial?: boolean;
  simulation?: { result: string; reason?: string; signal?: string };
};

function Blockers({ title, reasons }: { title: string; reasons: string[] }) {
  return (
    <div className="space-y-1">
      <h4 className="text-destructive font-medium">{title}</h4>
      <ul className="list-disc space-y-1 pl-4">
        {reasons.map((reason) => (
          <li key={reason}>
            {v2(
              reason === 'tool_required' && trialTools.length === 0
                ? 'scopeManual'
                : reason
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const fieldLabels: Record<string, string> = {
  typeId: 'type',
  name: 'name',
  en: 'nameEn',
  zh: 'alternateName',
  descriptionEn: 'description',
  descriptionZh: 'alternateDescription',
  image: 'image',
  sort: 'sort',
  offset: 'offset',
  n: 'attempts',
  amount: 'rewardAmount',
  dailyCap: 'dailyCredits',
  totalCap: 'totalCredits',
  dayBudget: 'dailyUsd',
  budget: 'totalUsd',
  maxCost: 'maxCost',
  dayCount: 'dayCount',
  ip: 'legacyIp',
  quantity: 'quantity',
  totalCount: 'totalCount',
  alert: 'alert',
  models: 'models',
  specs: 'specs',
  tools: 'tools',
  days: 'expiryDays',
  until: 'expiryEnd',
};
function fieldMessage(field: string) {
  if (field === 'days') return v2('invalidDays');
  if (field === 'offset') return v2('invalidOffset');
  if (field === 'alert') return v2('invalidAlert');
  if (field === 'sort') return v2('invalidOrder');
  if (field === 'binding') return v2('invalidThreshold');
  const key = fieldLabels[field];
  return key ? m['ops.v2.checkField']({ field: v2(key) }) : v2('invalid');
}

function issueSection(
  localError: string | undefined,
  field: string,
  reasons: string[]
) {
  if (localError) {
    return ['dailyBelowReward', 'totalBelowReward', 'invalidDuration'].includes(
      localError
    )
      ? 'basic'
      : 'limits';
  }
  if (field === 'binding' || reasons.includes('policy_missing'))
    return 'policy';
  if (field) {
    return [
      'name',
      'en',
      'zh',
      'n',
      'amount',
      'dailyCap',
      'totalCap',
      'dayBudget',
      'budget',
    ].includes(field)
      ? 'basic'
      : 'limits';
  }
  if (reasons.includes('tool_required'))
    return trialTools.length ? 'basic' : 'limits';
  if (
    reasons.some((code) =>
      [
        'dailyExceedsTotal',
        'trialBudgetLow',
        'membership_unavailable',
      ].includes(code)
    )
  )
    return 'basic';
  if (reasons.includes('ended')) return 'limits';
}

const numberText = (n: number) => (Number.isFinite(n) ? String(n) : '—');
const moneyText = (n: number) => (Number.isFinite(n) ? dollars(n) : '—');

function validityText(reward: RewardConfig) {
  if (reward.expiry === 'days')
    return `${m['rewards.days']()} · ${numberText(reward.days)}`;
  if (reward.expiry === 'fixed')
    return `${v2('expiryEnd')} · ${activityUtc(reward.until)}`;
  return `${v2('expiry')} · ${tDynamic('rewards.' + reward.expiry)}`;
}

export function PolicyFields({
  rule,
  change,
}: {
  rule: ActivityPolicyRule;
  change: (rule: ActivityPolicyRule) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <NumberField
          label={v2('device')}
          value={rule.device}
          change={(device) => change({ ...rule, device })}
        />
        <NumberField
          label={v2('ip')}
          value={rule.ip}
          change={(ip) => change({ ...rule, ip })}
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={rule.verifyAlways}
          onChange={(e) => change({ ...rule, verifyAlways: e.target.checked })}
        />
        {v2('verifyAlways')}
      </label>
      {!activityPolicyRule.safeParse(rule).success && (
        <p role="alert" className="text-destructive text-sm">
          {v2('invalidThreshold')}
        </p>
      )}
      <p className="text-muted-foreground text-xs">{v2('riskDay')}</p>
    </div>
  );
}
export function policySummary(rule: ActivityPolicyRule) {
  if (!activityPolicyRule.safeParse(rule).success)
    return v2('invalidThreshold');
  return `${v2('device')} ${rule.device} · ${rule.verifyAlways ? v2('verifyAlways') : `${v2('ip')} ${rule.ip}`}`;
}
export function NumberField({
  value,
  change,
  label,
  dollars: usd = false,
  placeholder,
  disabled,
}: {
  value: number;
  change: (value: number) => void;
  label: string;
  dollars?: boolean;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <label className="block min-w-0 space-y-1 text-sm font-medium">
      <span>{label}</span>
      <Input
        type="number"
        placeholder={placeholder}
        disabled={disabled}
        min={usd ? '0.01' : '1'}
        step={usd ? '0.01' : '1'}
        value={Number.isFinite(value) ? (usd ? value / 100 : value) : ''}
        onChange={(e) => {
          const amount = e.target.valueAsNumber;
          change(usd ? Math.round(amount * 100) : amount);
        }}
      />
    </label>
  );
}

export function ActivityEditor({
  initial,
  template,
  status,
  riskReport,
  can,
  onExit,
  onSettings,
  hidden,
  templateSelector,
  types,
  onCopy,
}: {
  initial: ActivityProposal;
  template?: GuardedTemplate;
  status: string;
  riskReport?: RiskReport;
  can: (key: string) => boolean;
  onExit: () => void;
  onSettings: () => void;
  onCopy: (proposal: ActivityProposal) => void;
  hidden: boolean;
  templateSelector?: (proposal: ActivityProposal) => ReactNode;
  types: ActivityType[];
}) {
  const form = useForm({ defaultValues: { proposal: initial } });
  const proposal = useStore(form.store, (s) => s.values.proposal);
  const c = proposal.config;
  const guest = proposal.engine === 'guest_trial';
  const [reviewProposal, setReview] = useState(proposal);
  const locale = useCurrentLocale();
  const daysBetween = (Date.parse(c.end) - Date.parse(c.start)) / dayMs;
  const wholeDays = Number.isInteger(daysBetween) && daysBetween > 0;
  const [invalidDays, setInvalidDays] = useState<number>();
  const totalCountChanged =
    status !== 'draft' &&
    initial.engine === 'guest_trial' &&
    proposal.engine === 'guest_trial' &&
    (initial.config.totalCount === undefined) !==
      (proposal.config.totalCount === undefined);
  const [section, setSection] = useState('basic');
  const panel = useRef<HTMLElement>(null);
  const localError =
    invalidDays !== undefined
      ? 'invalidDuration'
      : totalCountChanged
        ? 'totalCountLocked'
        : activityInputIssue(proposal);
  useEffect(() => {
    const timeout = setTimeout(() => setReview(proposal), 250);
    return () => clearTimeout(timeout);
  }, [proposal]);
  const shape = activityProposal.safeParse(proposal);
  const readyToReview =
    !hidden && !localError && shape.success && reviewProposal === proposal;
  const query = useQuery({
    queryKey: ['activities-v2-preflight', reviewProposal],
    queryFn: () =>
      apiPost<Review>(endpoint + '/preflight', { proposal: reviewProposal }),
    enabled: readyToReview,
    retry: false,
    staleTime: 0,
  });
  const current =
    readyToReview && query.isSuccess && !query.isFetching
      ? query.data
      : undefined;
  const feedback = activityBlockers(
    proposal,
    current?.blockers ?? [],
    current?.siteBudgetLow
  );
  const issue = shape.error?.issues[0]?.path;
  const field = String(
    issue?.[0] === 'binding' ? 'binding' : (issue?.[1] ?? '')
  );
  const target = issueSection(localError, field, feedback.activity);
  const queryClient = useQueryClient();
  const confirmation = useActivityConfirmation();
  const save = useMutation({
    mutationFn: ({ activate, token }: { activate: boolean; token?: string }) =>
      apiPost<Review>(endpoint + (activate ? '/enable' : ''), {
        proposal,
        ...(activate ? { confirmation: token } : {}),
      }),
    onSuccess: async () => {
      await Promise.all(
        [
          ['admin-guest'],
          ['admin-rewards'],
          ['admin-activity-risk'],
          ['rewards'],
          activityTypesKey,
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      );
      toast.success(v2('saved'));
      onExit();
    },
    onError: (error) => {
      toast.error(activityError(error));
      void query.refetch();
    },
  });
  const update = (patch: Partial<typeof c>) =>
    form.setFieldValue('proposal', {
      ...proposal,
      config: { ...c, ...patch },
    } as ActivityProposal);
  const ref = `${guest ? 'guest' : 'reward'}:${proposal.id}`;
  const savedBinding = riskReport?.registry?.bindings[ref];
  const canSetPolicy =
    can('activity-risk.read') &&
    can('activity-risk.write') &&
    !!riskReport?.registry;
  const binding =
    proposal.binding ??
    current?.binding ??
    savedBinding ??
    (!proposal.revision && can('activity-risk.read')
      ? defaultActivityBinding(
          proposal.engine,
          guest ? false : proposal.memberOnly
        )
      : undefined);
  const policy =
    binding &&
    resolveActivityPolicy(
      riskReport?.registry ?? { policies: {}, bindings: {} },
      binding
    );
  const legacy = riskReport?.policy;
  const legacyRule =
    !binding && legacy?.enabled && legacy.refs.includes(ref)
      ? { device: legacy.device, ip: legacy.ip, verifyAlways: false }
      : undefined;
  const activeRule = current?.policy ?? policy ?? legacyRule;
  const ruleSummary =
    legacyRule && legacy
      ? `${m['ops.v5.device']()} ${legacy.device} · ${m['ops.v5.ip']()} ${legacy.ip} · ${m['ops.v5.action']()} · ${v2(legacy.action)}`
      : activeRule && policySummary(activeRule);
  const bindingValue =
    binding?.mode === 'preset'
      ? binding.preset
      : binding?.mode === 'shared'
        ? binding.id
        : (binding?.mode ?? 'legacy');
  const writeable = guest
    ? can('promotions.write')
    : can(proposal.revision ? 'rewards.update' : 'rewards.create');
  const publish =
    writeable && can(guest ? 'promotions.publish' : 'rewards.publish');
  const name = guest
    ? proposal.config.name
    : [...new Set([proposal.config.zh, proposal.config.en])].join(' / ');
  const storedOptions = riskReport?.registry?.options?.[ref];
  const memberOnly =
    !guest &&
    (proposal.memberOnly ??
      current?.options.memberOnly ??
      storedOptions?.memberOnly);
  const originalMembersOnly = template
    ? template === 'member'
    : initial.engine !== 'guest_trial' && !!initial.memberOnly;
  const audienceChanged = !guest && originalMembersOnly !== !!memberOnly;
  const audience = guest
    ? v2('guestAudience')
    : memberOnly
      ? v2('memberAudience')
      : v2('verifiedAudience');
  const scope = guest ? cleanScope(proposal.config.tools) : [];
  const customTools = scope.filter((id) => !trialTools.includes(id));
  const checkout =
    guest &&
    (proposal.guestPurchase ??
      current?.options.guestPurchase ??
      storedOptions?.guestPurchase ??
      !!proposal.revision);
  const legacyCheckout = current?.siteCheckoutForLegacyTrial;
  const followsSite =
    guest &&
    legacyCheckout !== undefined &&
    proposal.guestPurchase === undefined;
  const checkoutSummary = followsSite
    ? v2(legacyCheckout ? 'checkoutFollowsOn' : 'checkoutFollowsOff')
    : v2(checkout ? 'on' : 'off');
  const scopeSummary = scope.length
    ? scope.join(', ')
    : !proposal.revision || current?.blockers.includes('tool_required')
      ? v2('noToolSelected')
      : current
        ? v2('allTools')
        : v2('checking');
  const benefit = guest
    ? `${numberText(proposal.config.n)} ${v2(proposal.config.daily ? 'usesPerDay' : 'usesTotal')}`
    : `${numberText(proposal.config.amount)} ${v2('credits')} · ${v2(proposal.engine === 'daily_checkin' ? 'oncePerDay' : 'oncePerCampaign')}`;
  const limits = guest
    ? `${v2('dailyUsd')} ${moneyText(proposal.config.dayBudget)} · ${v2('totalUsd')} ${moneyText(proposal.config.budget)}`
    : `${v2('dailyCredits')} ${numberText(proposal.config.dailyCap)} · ${v2('totalCredits')} ${numberText(proposal.config.totalCap)}`;
  const paused = status === 'paused';
  const live = status === 'active';
  const info = [
    audience,
    benefit,
    limits,
    !c.end && proposal.engine === 'once_claim'
      ? v2('missingEnd')
      : activityPeriod(c),
    ...(guest
      ? [
          `${v2('toolCatalog')} · ${scopeSummary}`,
          `${v2('checkoutOffer')} · ${checkoutSummary}`,
        ]
      : [validityText(proposal.config)]),
    ...(ruleSummary ? [ruleSummary] : []),
    ...(current?.warnings.map(v2) ?? []),
  ];
  const updateBinding = (next: ActivityPolicyBinding | undefined) =>
    form.setFieldValue('proposal', { ...proposal, binding: next });
  const activate = () => {
    if (!current || current.blockers.length) return;
    confirmation.confirm({
      title: v2(
        live ? 'confirmUpdate' : paused ? 'confirmResume' : 'confirmEnable'
      ),
      name,
      warning:
        audienceChanged && !memberOnly ? v2('broadenAudience') : undefined,
      summary: info,
      confirmLabel: v2(live ? 'applyUpdate' : paused ? 'resume' : 'enable'),
      run: () =>
        save.mutateAsync({ activate: true, token: current.confirmation }),
      message: activityError,
    });
  };
  return (
    <div hidden={hidden} className="space-y-3" data-testid="activity-editor">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">
          {v2(initial.revision ? 'edit' : 'new')}
        </h2>
        <Button
          variant="ghost"
          onClick={() =>
            confirmation.confirm({
              title: v2('discard'),
              run: async () => onExit(),
            })
          }
        >
          {v2('back')}
        </Button>
      </header>
      <div className={activityColumns}>
        <section
          ref={panel}
          className={activityPanel}
          aria-label={v2('configuration')}
        >
          <Tabs
            value={section}
            onValueChange={(value) => setSection(String(value))}
            className="min-w-0 flex-col gap-4"
          >
            <SectionTabs
              label={v2('configuration')}
              items={[
                { value: 'basic', label: v2('basics') },
                { value: 'limits', label: v2('scheduleLimits') },
                ...(canSetPolicy
                  ? [{ value: 'policy', label: v2('policy') }]
                  : []),
              ]}
            />
            <TabsContent
              value="basic"
              keepMounted
              className="min-w-0 space-y-4"
            >
              <div className="grid items-start gap-3 sm:grid-cols-2">
                {templateSelector?.(proposal) ?? (
                  <p className="text-sm font-semibold">{v2(initial.engine)}</p>
                )}
                <label className="text-sm font-medium">
                  {v2('audience')}
                  <select
                    className={activitySelect}
                    value={guest ? 'guest' : memberOnly ? 'member' : 'verified'}
                    disabled={guest}
                    onChange={(e) => {
                      if (!guest)
                        form.setFieldValue('proposal', {
                          ...proposal,
                          memberOnly: e.target.value === 'member',
                        });
                    }}
                  >
                    {guest ? (
                      <option value="guest">{v2('guestAudience')}</option>
                    ) : (
                      <>
                        <option value="verified">
                          {v2('verifiedAudience')}
                        </option>
                        {(capabilities.billing || memberOnly) && (
                          <option value="member">{v2('memberAudience')}</option>
                        )}
                      </>
                    )}
                  </select>
                </label>
                <NumberField
                  label={v2(guest ? 'attempts' : 'rewardAmount')}
                  value={guest ? proposal.config.n : proposal.config.amount}
                  change={(value) =>
                    update(guest ? { n: value } : { amount: value })
                  }
                />
                <NumberField
                  label={v2('duration')}
                  value={invalidDays ?? (wholeDays ? daysBetween : NaN)}
                  placeholder={v2(
                    c.end
                      ? 'customSchedule'
                      : proposal.engine === 'once_claim'
                        ? 'missingEnd'
                        : 'ongoing'
                  )}
                  change={(days) => {
                    const valid =
                      Number.isInteger(days) &&
                      days > 0 &&
                      days <= 365 &&
                      Number.isFinite(Date.parse(c.start));
                    setInvalidDays(
                      !valid && Number.isFinite(days) ? days : undefined
                    );
                    if (valid)
                      update({
                        end: new Date(
                          Date.parse(c.start) + days * dayMs
                        ).toISOString(),
                      });
                    else if (!Number.isFinite(days)) update({ end: '' });
                  }}
                />
                <NumberField
                  label={v2(guest ? 'dailyUsd' : 'dailyCredits')}
                  dollars={guest}
                  value={
                    guest ? proposal.config.dayBudget : proposal.config.dailyCap
                  }
                  change={(value) =>
                    update(guest ? { dayBudget: value } : { dailyCap: value })
                  }
                />
                <NumberField
                  label={v2(guest ? 'totalUsd' : 'totalCredits')}
                  dollars={guest}
                  value={
                    guest ? proposal.config.budget : proposal.config.totalCap
                  }
                  change={(value) =>
                    update(guest ? { budget: value } : { totalCap: value })
                  }
                />
              </div>
              {audienceChanged && (
                <p role="status" className="text-sm">
                  {v2(memberOnly ? 'narrowAudience' : 'broadenAudience')}
                </p>
              )}
              {guest && (
                <>
                  <fieldset className="min-w-0 space-y-2 text-sm">
                    <legend className="font-medium">{v2('toolCatalog')}</legend>
                    {trialTools.length ? (
                      <div className="max-h-40 space-y-1 overflow-auto rounded-lg border p-2">
                        {trialTools.map((id) => {
                          const item = tools.find((tool) => tool.id === id);
                          const selected = scope.includes(id);
                          return (
                            <label
                              key={id}
                              className="flex items-start gap-2 break-words"
                            >
                              <input
                                type="checkbox"
                                className="mt-1 shrink-0"
                                checked={selected}
                                onChange={() =>
                                  update({
                                    tools: selected
                                      ? scope.filter((tool) => tool !== id)
                                      : [...scope, id],
                                  })
                                }
                              />
                              <span>
                                {item
                                  ? toolCopy(item, locale).title
                                  : toolName(id)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-muted-foreground">
                        {v2('noTrialTools')}
                      </p>
                    )}
                    {customTools.length > 0 && (
                      <p className="text-muted-foreground break-words">
                        {v2('customToolScope')} · {customTools.join(', ')}
                      </p>
                    )}
                  </fieldset>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={checkout}
                      disabled={!capabilities.billing && !checkout}
                      onChange={(e) =>
                        form.setFieldValue('proposal', {
                          ...proposal,
                          guestPurchase: e.target.checked,
                        })
                      }
                    />
                    {v2(followsSite ? 'checkoutFollows' : 'guestPurchase')}
                  </label>
                  {legacyCheckout !== undefined && !followsSite && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        form.setFieldValue('proposal', {
                          ...proposal,
                          guestPurchase: undefined,
                        })
                      }
                    >
                      {v2('checkoutRestore')}
                    </Button>
                  )}
                  <p className="text-muted-foreground text-xs">
                    {v2(
                      capabilities.billing ? 'checkoutScope' : 'setupBilling'
                    )}
                  </p>
                </>
              )}
              {guest ? (
                <form.Field name="proposal.config.name">
                  {(field) => <TextField field={field} label={v2('name')} />}
                </form.Field>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <form.Field name="proposal.config.en">
                    {(field) => (
                      <TextField field={field} label={v2('nameEn')} />
                    )}
                  </form.Field>
                  <form.Field name="proposal.config.zh">
                    {(field) => (
                      <TextField field={field} label={v2('alternateName')} />
                    )}
                  </form.Field>
                </div>
              )}
            </TabsContent>
            <TabsContent
              value="limits"
              keepMounted
              className="min-w-0 space-y-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="min-w-0 space-y-1 text-sm">
                  {v2('start')}
                  <ActivityDateInput
                    value={c.start}
                    change={(start) => {
                      setInvalidDays(undefined);
                      update({ start });
                    }}
                    disabled={status !== 'draft' && !!initial.revision}
                  />
                </label>
                <label className="min-w-0 space-y-1 text-sm">
                  {v2('end')}
                  <ActivityDateInput
                    value={c.end}
                    change={(end) => {
                      setInvalidDays(undefined);
                      update({ end });
                    }}
                  />
                </label>
              </div>
              <p className="text-muted-foreground text-xs">
                {v2('timeBoundary')}
              </p>
              <label className="block text-sm">
                {v2('type')}
                <select
                  value={c.typeId ?? builtinActivityTypeId(proposal.engine)}
                  className={activitySelect}
                  onChange={(e) => update({ typeId: e.target.value })}
                >
                  <option value={builtinActivityTypeId(proposal.engine)}>
                    {v2('builtin')}
                  </option>
                  {types
                    .filter(
                      (type) =>
                        !type.builtin &&
                        type.engine === proposal.engine &&
                        (type.status === 'active' || type.id === c.typeId)
                    )
                    .map((type) => (
                      <option value={type.id} key={type.id}>
                        {typeName(type, locale)}
                      </option>
                    ))}
                </select>
              </label>
              {types.some(
                (type) => !type.builtin && type.engine === proposal.engine
              ) && (
                <p className="text-muted-foreground text-xs">
                  {v2('typeScope')}
                </p>
              )}
              {guest ? (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={proposal.config.daily}
                      disabled={status !== 'draft'}
                      onChange={(e) => update({ daily: e.target.checked })}
                    />
                    {v2('resetDaily')}
                  </label>
                  <div className="grid items-end gap-3 min-[375px]:grid-cols-2">
                    <NumberField
                      label={v2('maxCost')}
                      dollars
                      value={proposal.config.maxCost}
                      change={(maxCost) => update({ maxCost })}
                    />
                    <NumberField
                      label={v2('dayCount')}
                      value={proposal.config.dayCount}
                      change={(dayCount) => update({ dayCount })}
                    />
                    <NumberField
                      label={v2('legacyIp')}
                      value={proposal.config.ip}
                      change={(ip) => update({ ip })}
                    />
                    <NumberField
                      label={v2('quantity')}
                      value={proposal.config.quantity}
                      change={(quantity) => update({ quantity })}
                    />
                    <NumberField
                      label={v2('totalCount')}
                      value={proposal.config.totalCount ?? NaN}
                      disabled={
                        status !== 'draft' &&
                        initial.engine === 'guest_trial' &&
                        initial.config.totalCount === undefined
                      }
                      change={(totalCount) =>
                        update({
                          totalCount: Number.isFinite(totalCount)
                            ? totalCount
                            : undefined,
                        })
                      }
                    />
                    <NumberField
                      label={v2('alert')}
                      value={proposal.config.alert}
                      change={(alert) => update({ alert })}
                    />
                    {(['models', 'specs'] as const).map((key) => (
                      <label key={key} className="block text-sm">
                        {v2(key)}
                        <Input
                          value={proposal.config[key].join(',')}
                          onChange={(e) =>
                            update({ [key]: e.target.value.split(/[,，]/) })
                          }
                        />
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm">
                    {v2('expiry')}
                    <select
                      className={activitySelect}
                      value={proposal.config.expiry}
                      onChange={(e) =>
                        update({
                          expiry: e.target
                            .value as typeof proposal.config.expiry,
                          // Hidden days must not keep a different expiry mode invalid.
                          days: rewardValidityDays.safeParse(
                            proposal.config.days
                          ).success
                            ? proposal.config.days
                            : 7,
                        })
                      }
                    >
                      {['today', 'days', 'fixed', 'forever'].map((mode) => (
                        <option key={mode} value={mode}>
                          {tDynamic('rewards.' + mode)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {proposal.config.expiry === 'days' && (
                    <NumberField
                      label={v2('expiryDays')}
                      value={proposal.config.days}
                      change={(days) => update({ days })}
                    />
                  )}
                  {proposal.config.expiry === 'fixed' && (
                    <label className="min-w-0 text-sm">
                      {v2('expiryEnd')}
                      <ActivityDateInput
                        value={proposal.config.until}
                        change={(until) => update({ until })}
                      />
                    </label>
                  )}
                  <label className="text-sm">
                    {v2('offset')}
                    <Input
                      type="number"
                      value={
                        Number.isFinite(proposal.config.offset)
                          ? proposal.config.offset
                          : ''
                      }
                      disabled={status !== 'draft'}
                      onChange={(e) =>
                        update({ offset: e.target.valueAsNumber })
                      }
                    />
                  </label>
                  <form.Field name="proposal.config.descriptionEn">
                    {(field) => (
                      <TextField field={field} label={v2('description')} />
                    )}
                  </form.Field>
                  <form.Field name="proposal.config.descriptionZh">
                    {(field) => (
                      <TextField
                        field={field}
                        label={v2('alternateDescription')}
                      />
                    )}
                  </form.Field>
                  <form.Field name="proposal.config.image">
                    {(field) => <TextField field={field} label={v2('image')} />}
                  </form.Field>
                  <label className="text-sm">
                    {v2('sort')}
                    <Input
                      type="number"
                      value={
                        Number.isFinite(proposal.config.sort)
                          ? proposal.config.sort
                          : ''
                      }
                      onChange={(e) => update({ sort: e.target.valueAsNumber })}
                    />
                  </label>
                </div>
              )}
              {guest && (
                <>
                  <label className="block space-y-1 text-sm font-medium">
                    <span>{v2('tools')}</span>
                    <Input
                      value={proposal.config.tools.join(',')}
                      onChange={(e) =>
                        update({ tools: e.target.value.split(/[,，]/) })
                      }
                    />
                  </label>
                  <p className="text-muted-foreground text-xs">
                    {v2('scopeHint')}
                  </p>
                </>
              )}
            </TabsContent>
            {canSetPolicy && (
              <TabsContent
                value="policy"
                keepMounted
                className="min-w-0 space-y-4"
              >
                <label className="block text-sm">
                  {v2('policy')}
                  <select
                    className={activitySelect}
                    value={bindingValue}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (value === 'independent')
                        updateBinding({
                          mode: 'independent',
                          rule: activeRule ?? activityPolicyPresets.standard,
                        });
                      else if (value === 'legacy') updateBinding(undefined);
                      else if (
                        value === 'relaxed' ||
                        value === 'standard' ||
                        value === 'strict'
                      )
                        updateBinding({ mode: 'preset', preset: value });
                      else updateBinding({ mode: 'shared', id: value });
                    }}
                  >
                    {proposal.revision > 0 && !savedBinding && (
                      <option value="legacy">{v2('legacyPolicy')}</option>
                    )}
                    {Object.keys(activityPolicyPresets).map((key) => (
                      <option key={key} value={key}>
                        {v2(key)}
                      </option>
                    ))}
                    {Object.entries(riskReport?.registry?.policies ?? {}).map(
                      ([id, item]) => (
                        <option key={id} value={id}>
                          {item.name}
                        </option>
                      )
                    )}
                    <option value="independent">{v2('independent')}</option>
                  </select>
                </label>
                {binding?.mode === 'independent' && (
                  <PolicyFields
                    rule={binding.rule}
                    change={(rule) =>
                      updateBinding({ mode: 'independent', rule })
                    }
                  />
                )}
              </TabsContent>
            )}
          </Tabs>
          <div className="border-t pt-3 text-sm">
            <strong>{v2('policy')}</strong>
            <p className="text-muted-foreground">
              {ruleSummary ??
                v2(
                  !can('activity-risk.read')
                    ? 'policyRestricted'
                    : binding || !riskReport
                      ? 'checking'
                      : 'legacyPolicy'
                )}
            </p>
          </div>
          {can('activity-risk.read') && !hidden && (
            <ActivitySimulation
              proposal={proposal}
              valid={shape.success && !localError}
            />
          )}
          {initial.revision > 0 &&
            (guest ? can('promotions.write') : can('rewards.create')) && (
              <Button variant="ghost" onClick={() => onCopy(proposal)}>
                {v2('copy')}
              </Button>
            )}
        </section>
        <aside
          className={activityPanel + ' min-[1100px]:sticky min-[1100px]:top-4'}
        >
          <h3 className="text-lg font-semibold">{v2('review')}</h3>
          <ul className="divide-y text-sm [overflow-wrap:anywhere]">
            {info.map((line, index) => (
              <li key={index} className="py-2">
                {line}
              </li>
            ))}
          </ul>
          {current && (
            <p className="text-sm">
              {v2('availableLimit')}{' '}
              {guest ? dollars(current.ceiling) : current.ceiling}
            </p>
          )}
          <div aria-live="polite" className="space-y-2 text-sm">
            {!shape.success || localError ? (
              <p role="alert" className="text-destructive">
                {localError ? v2(localError) : fieldMessage(field)}
              </p>
            ) : query.isError && reviewProposal === proposal ? (
              <>
                <p role="alert">{activityError(query.error)}</p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  {m['common.error.retry']()}
                </Button>
              </>
            ) : !current ? (
              <p>{v2('checking')}</p>
            ) : current.blockers.length === 0 ? (
              <p className="font-medium">{v2('ready')}</p>
            ) : (
              feedback.activity.length > 0 && (
                <Blockers
                  title={v2('activityIssues')}
                  reasons={feedback.activity}
                />
              )
            )}
            {target &&
              section !== target &&
              (target !== 'policy' || canSetPolicy) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSection(target);
                    requestAnimationFrame(() => {
                      panel.current
                        ?.querySelector<HTMLElement>(
                          '[role="tab"][aria-selected="true"]'
                        )
                        ?.focus({ preventScroll: true });
                      panel.current?.scrollIntoView({ block: 'start' });
                    });
                  }}
                >
                  {v2(
                    target === 'limits'
                      ? 'goLimits'
                      : target === 'policy'
                        ? 'goPolicy'
                        : 'goBasics'
                  )}
                </Button>
              )}
            {feedback.site.length > 0 && (
              <div className="space-y-2">
                <Blockers title={v2('siteIssues')} reasons={feedback.site} />
                {can('guest.read') && can('guest.configure') ? (
                  <Button size="sm" variant="outline" onClick={onSettings}>
                    {v2('fixSettings')}
                  </Button>
                ) : (
                  <p>{v2('contact')}</p>
                )}
              </div>
            )}
          </div>
          {publish && (
            <Button
              className="w-full"
              disabled={
                !current ||
                !!current.blockers.length ||
                save.isPending ||
                query.isFetching ||
                query.isError
              }
              onClick={activate}
            >
              {v2(
                live ? 'reviewUpdate' : paused ? 'reviewResume' : 'reviewEnable'
              )}
            </Button>
          )}
          {writeable && status !== 'active' && (
            <Button
              className="w-full"
              variant="outline"
              disabled={!shape.success || !!localError || save.isPending}
              onClick={() => save.mutate({ activate: false })}
            >
              {v2(paused ? 'savePaused' : 'saveDraft')}
            </Button>
          )}
          {save.error && (
            <p role="alert" className="text-destructive text-sm">
              {activityError(save.error)}
            </p>
          )}
        </aside>
      </div>
      {confirmation.dialog}
    </div>
  );
}

export function ModeSummary({
  submit,
  purchase,
}: {
  submit: boolean;
  purchase: boolean;
}) {
  return <strong>{v2(operatingMode(submit, purchase))}</strong>;
}

function ActivitySimulation({
  proposal,
  valid,
}: {
  proposal: ActivityProposal;
  valid: boolean;
}) {
  const guest = proposal.engine === 'guest_trial';
  const [sample, setSample] = useState<ParticipationSample>({
    action: guest ? 'submit' : 'claim',
    device: 0,
    ip: 0,
    identity: guest ? 'guest' : 'verified',
  });
  const dryRun = useMutation({
    mutationFn: (input: {
      proposal: ActivityProposal;
      simulate: ParticipationSample;
    }) => apiPost<Review>(endpoint + '/preflight', input),
  });
  const freshSimulation =
    dryRun.variables?.proposal === proposal &&
    dryRun.variables?.simulate === sample;
  const simulation = freshSimulation ? dryRun.data?.simulation : undefined;
  return (
    <AdminDetailDialog
      title={v2('simulate')}
      trigger={
        <Button type="button" variant="outline">
          <FlaskConical aria-hidden />
          {v2('simulate')}
        </Button>
      }
    >
      <div className="space-y-3">
        <p className="text-muted-foreground text-xs">{v2('simulateHelp')}</p>
        {sample.action === 'submit' && (
          <p className="text-muted-foreground text-xs">{v2('trialEstimate')}</p>
        )}
        <label className="block text-sm">
          {v2('simulateAction')}
          <select
            className={activitySelect}
            value={sample.action}
            onChange={(e) =>
              setSample({
                ...sample,
                action: e.target.value as ParticipationSample['action'],
              })
            }
          >
            {(guest ? ['submit', 'checkout'] : ['claim']).map((action) => (
              <option key={action} value={action}>
                {v2('simulate_' + action)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          {v2('audience')}
          <select
            className={activitySelect}
            value={sample.identity}
            onChange={(e) =>
              setSample({
                ...sample,
                identity: e.target.value as ParticipationSample['identity'],
              })
            }
          >
            {['guest', 'unverified', 'verified', 'member'].map((identity) => (
              <option key={identity} value={identity}>
                {v2(identity + 'Audience')}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0 text-sm">
          {v2('simulateAt')}
          <ActivityDateInput
            value={sample.at ?? ''}
            change={(at) => setSample({ ...sample, at: at || undefined })}
          />
        </label>
        {sample.action === 'checkout' ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={sample.verifiedGuestEmail ?? false}
              onChange={(e) =>
                setSample({
                  ...sample,
                  verifiedGuestEmail: e.target.checked,
                })
              }
            />
            {v2('simulateVerifiedEmail')}
          </label>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {(sample.action === 'submit'
                ? ([
                    'device',
                    'ip',
                    'ownerUses',
                    'trialDeviceUses',
                    'trialNetworkUses',
                    'activityDailyUses',
                    'activityTotalUses',
                  ] as const)
                : (['device', 'ip'] as const)
              ).map((key) => (
                <label className="min-w-0 text-sm" key={key}>
                  {v2(
                    key === 'device'
                      ? 'previousDevice'
                      : key === 'ip'
                        ? 'previousIp'
                        : key
                  )}
                  <Input
                    type="number"
                    min="0"
                    step="1"
                    value={sample[key] ?? 0}
                    onChange={(e) =>
                      setSample({
                        ...sample,
                        [key]:
                          e.target.value === '' ? 0 : e.target.valueAsNumber,
                      })
                    }
                  />
                </label>
              ))}
            </div>
            {sample.action === 'claim' && (
              <label className="block min-w-0 text-sm">
                {v2('simulateLastClaim')}
                <ActivityDateInput
                  value={sample.lastClaimAt ?? ''}
                  change={(lastClaimAt) =>
                    setSample({
                      ...sample,
                      lastClaimAt: lastClaimAt || undefined,
                    })
                  }
                />
              </label>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={sample.verifiedChallenge ?? false}
                onChange={(e) =>
                  setSample({
                    ...sample,
                    verifiedChallenge: e.target.checked,
                  })
                }
              />
              {v2('simulateVerifiedChallenge')}
            </label>
          </>
        )}
        <Button
          onClick={() => dryRun.mutate({ proposal, simulate: sample })}
          disabled={!valid || dryRun.isPending}
        >
          {v2('simulate')}
        </Button>
        {simulation && (
          <p role="status">
            {v2(simulation.result)}{' '}
            {simulation.signal && `· ${v2('event_' + simulation.signal)}`}
            {simulation.reason && `· ${v2(simulation.reason)}`}
          </p>
        )}
        {freshSimulation && dryRun.error && (
          <p role="alert">{activityError(dryRun.error)}</p>
        )}
      </div>
    </AdminDetailDialog>
  );
}
